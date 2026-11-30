import { app, safeStorage } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { LICENSE_ENFORCED, licenseErrorMessage, type LicenseSnapshot, type LicenseState } from '@shared/license'
import { createLicenseClient, LicenseError, type LicenseStore } from './licenseClient'

/** The licence service. Override with PULSOCLIP_LICENSE_API for testing against a local server. */
export const LICENSE_API = process.env.PULSOCLIP_LICENSE_API ?? 'https://api.pulsoclip.online'

interface OnDisk {
  state: LicenseState
  /** The key, encrypted with the OS keychain when it is available. */
  keyEncrypted: string
}

function storePath(): string {
  return join(app.getPath('userData'), 'license.json')
}

function encrypt(key: string): string {
  if (!key) return ''
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(key).toString('base64')
    : 'plain:' + Buffer.from(key, 'utf8').toString('base64')
}

function decrypt(stored: string): string {
  if (!stored) return ''
  try {
    return stored.startsWith('plain:')
      ? Buffer.from(stored.slice(6), 'base64').toString('utf8')
      : safeStorage.decryptString(Buffer.from(stored, 'base64'))
  } catch {
    return ''
  }
}

const fileStore: LicenseStore = {
  read() {
    const path = storePath()
    if (!existsSync(path)) return null
    try {
      const data = JSON.parse(readFileSync(path, 'utf8')) as OnDisk
      if (!data?.state?.deviceId) return null
      const key = decrypt(data.keyEncrypted)
      // A key we can no longer decrypt (a different Windows account) is treated as no key.
      return { state: key || !data.state.hasKey ? data.state : { ...data.state, hasKey: false, instanceId: null }, key }
    } catch {
      return null
    }
  },
  write({ state, key }) {
    mkdirSync(app.getPath('userData'), { recursive: true })
    const data: OnDisk = { state, keyEncrypted: encrypt(key) }
    writeFileSync(storePath(), JSON.stringify(data, null, 2), 'utf8')
  }
}

/**
 * A hash of an id the operating system gives this computer (not of anything personal), so the
 * service can tell that it already gave this computer a trial even after the app's files are deleted.
 */
function machineId(): string {
  let raw = ''
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 5000 })
      raw = /MachineGuid\s+REG_SZ\s+(\S+)/.exec(out)?.[1] ?? ''
    } else if (process.platform === 'darwin') {
      raw = /"IOPlatformUUID"\s*=\s*"([^"]+)"/.exec(execFileSync('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8', timeout: 5000 }))?.[1] ?? ''
    } else if (existsSync('/etc/machine-id')) {
      raw = readFileSync('/etc/machine-id', 'utf8').trim()
    }
  } catch {
    raw = ''
  }
  // Without an id the trial is tied to this install only, which is the old (local) behaviour.
  if (!raw) raw = 'install:' + (fileStore.read()?.state.deviceId ?? randomUUID())
  return createHash('sha256').update('pulsoclip-trial:' + raw).digest('hex')
}

let client: ReturnType<typeof createLicenseClient> | null = null
function licenseClient(): ReturnType<typeof createLicenseClient> {
  client ??= createLicenseClient({
    api: LICENSE_API,
    store: fileStore,
    appVersion: app.getVersion(),
    deviceName: hostname().slice(0, 60),
    newDeviceId: randomUUID,
    // Only the installed app locks itself; running from source (development, tests) never does.
    enforced: LICENSE_ENFORCED && app.isPackaged,
    machineId
  })
  return client
}

/** A readable error for the interface; the original LicenseError code stays in `cause`. */
function readable(error: unknown): Error {
  return error instanceof LicenseError
    ? new Error(licenseErrorMessage(error.code), { cause: error })
    : error instanceof Error ? error : new Error(String(error))
}

export function getLicense(): LicenseSnapshot {
  return licenseClient().snapshot()
}

export async function activateLicense(key: string): Promise<LicenseSnapshot> {
  try { return await licenseClient().activate(key) } catch (error) { throw readable(error) }
}

export async function deactivateLicense(): Promise<LicenseSnapshot> {
  try { return await licenseClient().deactivate() } catch (error) { throw readable(error) }
}

export async function refreshLicense(force = false): Promise<LicenseSnapshot> {
  try { return await licenseClient().refresh(force) } catch (error) { throw readable(error) }
}

export function setLicenseCloud(value: boolean): LicenseSnapshot {
  return licenseClient().setUseCredits(value)
}

/**
 * Where AI requests go when the person runs them on PulsoClip credits: the
 * service's OpenAI-compatible base, the licence key as the credential, and the
 * id of this computer's activation. Null when credits are not in use (or the
 * licence cannot be trusted right now), so the app keeps using the person's own keys.
 */
export function cloudRoute(): { base: string; key: string; instanceId: string } | null {
  try {
    const saved = fileStore.read()
    if (!saved || !saved.key || !saved.state.hasKey || !saved.state.instanceId || saved.state.useCredits !== true) return null
    const status = getLicense().status
    // The free trial also runs on the service's credits (one video and one thumbnail).
    if (status !== 'active' && status !== 'offline' && !(status === 'trial' && saved.state.trial === true)) return null
    return { base: `${LICENSE_API}/v1`, key: saved.key, instanceId: saved.state.instanceId }
  } catch {
    return null
  }
}

/** Calls an authenticated route of the service with this computer's licence. */
async function authed(path: string, init: { method: 'GET' | 'POST'; body?: unknown }): Promise<Record<string, unknown>> {
  const saved = fileStore.read()
  if (!saved || !saved.key || !saved.state.hasKey || !saved.state.instanceId) throw new Error('Activa tu licencia para usar los créditos de imágenes.')
  let response: Response
  try {
    response = await fetch(LICENSE_API + path, {
      method: init.method,
      headers: { Authorization: `Bearer ${saved.key}`, 'X-Pulso-Instance': saved.state.instanceId, 'Content-Type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(20_000),
      redirect: 'error'
    })
  } catch {
    throw new Error('No se pudo conectar con el servicio de PulsoClip. Revisa tu conexión e inténtalo de nuevo.')
  }
  const data = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) throw new Error(typeof data.message === 'string' && data.message ? data.message : 'El servicio de créditos no está disponible por ahora.')
  return data
}

/** Image credits left in the Creem wallet, or null when there is no wallet yet or it cannot be read. */
export async function getImageCredits(): Promise<number | null> {
  try {
    const data = await authed('/v1/balance', { method: 'GET' })
    return typeof data.imageCredits === 'number' && Number.isFinite(data.imageCredits) ? data.imageCredits : null
  } catch {
    return null
  }
}

/** A Creem checkout page to buy more image credits; the caller opens it in the browser. */
export async function imageCreditsCheckoutUrl(pack: number, kind: 'image' | 'ai' = 'image'): Promise<string> {
  const data = await authed('/v1/credits/checkout', { method: 'POST', body: { kind, pack: Math.min(3, Math.max(1, Math.floor(pack) || 1)) } })
  const url = typeof data.url === 'string' ? data.url : ''
  if (!/^https:\/\//i.test(url)) throw new Error('El servicio no devolvió una página de pago válida.')
  return url
}

/** Checks the key in the background at start-up and then every few hours; never throws. */
export function startLicenseChecks(): void {
  // A computer with no key asks the service for its free trial first, then the usual re-check runs.
  // The community edition never asks for a trial: it only re-checks a licence that was bought and activated.
  const check = (): void => { void (LICENSE_ENFORCED ? licenseClient().ensureTrial() : Promise.resolve()).then(() => licenseClient().refresh()).catch(() => undefined) }
  setTimeout(check, 1_500)
  setInterval(check, 6 * 3_600_000).unref()
}
