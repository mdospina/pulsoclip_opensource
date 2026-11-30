import {
  TRIAL_DAYS, evaluateLicense, isLicenseKeyFormat, maskLicenseKey, normalizeLicenseKey, shouldRevalidate,
  type LicenseErrorCode, type LicenseSnapshot, type LicenseState
} from '@shared/license'

/**
 * Talks to the PulsoClip licence service. Pure of Electron: the store, the
 * clock and the network are injected so the rules can be tested offline.
 *
 * Contract (see docs/licencias-api.md):
 *   POST /v1/licenses/activate    { key, deviceId, deviceName, appVersion } → { instanceId, licensedMajor, credits }
 *   POST /v1/licenses/validate    { key, instanceId, deviceId, appVersion } → { licensedMajor, credits }
 *   POST /v1/licenses/deactivate  { key, instanceId }                       → { ok: true }
 *   errors: HTTP 4xx/5xx with { error: LicenseErrorCode }
 */

export class LicenseError extends Error {
  constructor(readonly code: LicenseErrorCode, message: string) {
    super(message)
    this.name = 'LicenseError'
  }
}

export interface LicenseStore {
  read(): { state: LicenseState; key: string } | null
  write(value: { state: LicenseState; key: string }): void
}

export interface LicenseClientOptions {
  api: string
  store: LicenseStore
  request?: typeof fetch
  now?: () => number
  appVersion: string
  deviceName: string
  newDeviceId: () => string
  timeoutMs?: number
  /** Whether this copy may lock itself. Defaults to the shared LICENSE_ENFORCED flag. */
  enforced?: boolean
  /** A stable hash of this computer, so the service can tell it already gave it a trial. */
  machineId?: () => string
}

const KNOWN: ReadonlySet<string> = new Set(['invalid_key', 'limit_reached', 'revoked', 'wrong_version', 'rate_limited', 'trial_expired'])
const DAY_MS = 86_400_000

export function createLicenseClient(options: LicenseClientOptions): {
  snapshot(): LicenseSnapshot
  activate(rawKey: string): Promise<LicenseSnapshot>
  refresh(force?: boolean): Promise<LicenseSnapshot>
  /** Asks the service for this computer's free trial when it has no key at all. Never throws. */
  ensureTrial(): Promise<LicenseSnapshot>
  deactivate(): Promise<LicenseSnapshot>
  setUseCredits(value: boolean): LicenseSnapshot
} {
  const request = options.request ?? fetch
  const now = options.now ?? Date.now
  const timeout = options.timeoutMs ?? 15_000

  function load(): { state: LicenseState; key: string } {
    const saved = options.store.read()
    if (saved) return saved
    const fresh = {
      state: {
        deviceId: options.newDeviceId(), trialStartedAt: now(), hasKey: false, instanceId: null,
        licensedMajor: null, lastValidatedAt: null, revoked: false, credits: null
      } satisfies LicenseState,
      key: ''
    }
    options.store.write(fresh)
    return fresh
  }

  function snapshot(): LicenseSnapshot {
    const { state, key } = load()
    return evaluateLicense(state, now(), options.appVersion, maskLicenseKey(key), options.enforced)
  }

  async function post(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    let response: Response
    try {
      response = await request(options.api + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
        redirect: 'error'
      })
    } catch {
      throw new LicenseError('unavailable', 'unavailable')
    }
    const data = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok) {
      const code = typeof data.error === 'string' && KNOWN.has(data.error) ? data.error as LicenseErrorCode : 'unavailable'
      throw new LicenseError(code, code)
    }
    return data
  }

  const credits = (data: Record<string, unknown>): number | null =>
    typeof data.credits === 'number' && Number.isFinite(data.credits) ? Math.max(0, Math.floor(data.credits)) : null
  const major = (data: Record<string, unknown>): number | null =>
    typeof data.licensedMajor === 'number' && Number.isInteger(data.licensedMajor) ? data.licensedMajor : null

  async function ensureTrial(): Promise<LicenseSnapshot> {
    const { state } = load()
    if (state.hasKey || !options.machineId) return snapshot()
    try {
      const data = await post('/v1/trial/start', {
        machineId: options.machineId(), deviceId: state.deviceId, deviceName: options.deviceName, appVersion: options.appVersion
      })
      const endsAt = typeof data.trialEndsAt === 'number' && Number.isFinite(data.trialEndsAt) ? data.trialEndsAt : null
      if (data.expired === true && endsAt) {
        // The service remembers this computer already used its trial: line the local clock up so the app locks.
        options.store.write({ key: '', state: { ...state, hasKey: false, trial: false, trialEndsAt: null, trialStartedAt: endsAt - TRIAL_DAYS * DAY_MS } })
      } else if (typeof data.key === 'string' && typeof data.instanceId === 'string' && endsAt) {
        options.store.write({
          key: data.key,
          state: {
            ...state, hasKey: true, trial: true, trialEndsAt: endsAt, instanceId: data.instanceId, licensedMajor: major(data),
            lastValidatedAt: now(), revoked: false, credits: credits(data), useCredits: true
          }
        })
      }
    } catch {
      // Offline or the service is down: the local trial clock keeps running and the next start tries again.
    }
    return snapshot()
  }

  return {
    snapshot,
    ensureTrial,

    async activate(rawKey: string): Promise<LicenseSnapshot> {
      const key = normalizeLicenseKey(rawKey)
      if (!isLicenseKeyFormat(key)) throw new LicenseError('invalid_key', 'invalid_key')
      const { state } = load()
      const data = await post('/v1/licenses/activate', {
        key, deviceId: state.deviceId, deviceName: options.deviceName, appVersion: options.appVersion
      })
      if (typeof data.instanceId !== 'string' || !data.instanceId) throw new LicenseError('unavailable', 'unavailable')
      options.store.write({
        key,
        state: {
          ...state, hasKey: true, instanceId: data.instanceId, licensedMajor: major(data),
          lastValidatedAt: now(), revoked: false, credits: credits(data), trial: false, trialEndsAt: null
        }
      })
      return snapshot()
    },

    /** Re-checks the key when it is due (or when forced). A network failure keeps the last good state. */
    async refresh(force = false): Promise<LicenseSnapshot> {
      const { state, key } = load()
      if (!state.hasKey || !state.instanceId || (!force && !shouldRevalidate(state, now()))) return snapshot()
      try {
        const data = await post('/v1/licenses/validate', {
          key, instanceId: state.instanceId, deviceId: state.deviceId, appVersion: options.appVersion
        })
        options.store.write({
          key,
          state: {
            ...state, lastValidatedAt: now(), revoked: false, licensedMajor: major(data) ?? state.licensedMajor, credits: credits(data) ?? state.credits,
            ...(state.trial && typeof data.trialEndsAt === 'number' ? { trialEndsAt: data.trialEndsAt } : {})
          }
        })
      } catch (error) {
        if (error instanceof LicenseError && error.code === 'trial_expired') {
          options.store.write({ key, state: { ...state, trialEndsAt: now() } })
        } else if (error instanceof LicenseError && error.code === 'invalid_key' && state.trial) {
          // The trial key was replaced (the same computer started it again): ask for the current one.
          options.store.write({ key: '', state: { ...state, hasKey: false, trial: false, trialEndsAt: null, instanceId: null, credits: null } })
          return ensureTrial()
        } else if (error instanceof LicenseError && (error.code === 'revoked' || error.code === 'invalid_key')) {
          options.store.write({ key, state: { ...state, revoked: true } })
        } else if (force) {
          throw error
        }
      }
      return snapshot()
    },

    setUseCredits(value: boolean): LicenseSnapshot {
      const saved = load()
      options.store.write({ key: saved.key, state: { ...saved.state, useCredits: value && saved.state.hasKey } })
      return snapshot()
    },

    /** Frees this computer's slot so the key can be used on another one. */
    async deactivate(): Promise<LicenseSnapshot> {
      const { state, key } = load()
      if (!state.hasKey || !state.instanceId) return snapshot()
      try {
        await post('/v1/licenses/deactivate', { key, instanceId: state.instanceId })
      } catch (error) {
        if (!(error instanceof LicenseError) || (error.code !== 'invalid_key' && error.code !== 'revoked')) throw error
      }
      options.store.write({
        key: '',
        state: { ...state, hasKey: false, trial: false, trialEndsAt: null, instanceId: null, licensedMajor: null, lastValidatedAt: null, revoked: false, credits: null, useCredits: false }
      })
      return snapshot()
    }
  }
}
