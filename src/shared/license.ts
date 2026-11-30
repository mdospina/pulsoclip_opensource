/**
 * Licence and trial rules, kept pure so they can be tested without Electron or
 * a server. One purchase licenses a major version for up to two computers; the
 * app checks the key against the PulsoClip licence service now and then and
 * keeps working offline for a grace period.
 */

/**
 * When true, the packaged app locks itself once the trial ends and no valid licence is active.
 * Builds run from source (npm run dev, tests) are never locked; see `enforcementOn` in main/license.ts.
 */
export const LICENSE_ENFORCED = false

export const TRIAL_DAYS = 15
/** How long the app trusts its last successful check when it cannot reach the service. */
export const OFFLINE_GRACE_DAYS = 7
/** How often a connected app re-checks its key. */
export const REVALIDATE_HOURS = 24

const DAY_MS = 86_400_000

export const LICENSE_KEY_PATTERN = /^PULSO(?:-[A-Z0-9]{5}){4}$/

/** Upper-cases and trims what a person pasted. */
export function normalizeLicenseKey(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '')
}

export function isLicenseKeyFormat(input: string): boolean {
  return LICENSE_KEY_PATTERN.test(normalizeLicenseKey(input))
}

/** "PULSO-ABCDE-…-WXYZ1" → "PULSO-•••••-•••••-•••••-WXYZ1": enough to recognise, not to reuse. */
export function maskLicenseKey(key: string): string {
  const parts = normalizeLicenseKey(key).split('-')
  if (parts.length !== 5) return ''
  return [parts[0], '•••••', '•••••', '•••••', parts[4]].join('-')
}

/** What the app remembers between runs (the key itself is stored encrypted elsewhere). */
export interface LicenseState {
  /** Random id of this computer, created once. */
  deviceId: string
  /** When the free trial started (ms since epoch). */
  trialStartedAt: number
  hasKey: boolean
  /** Id the service gave this computer when the key was activated. */
  instanceId: string | null
  /** Highest app major version the key covers. */
  licensedMajor: number | null
  /** Last time the service confirmed the key (ms), or null. */
  lastValidatedAt: number | null
  /** The service said the key was revoked or refunded. */
  revoked: boolean
  credits: number | null
  /** The person chose to run the AI features on PulsoClip credits instead of their own keys. */
  useCredits?: boolean
  /**
   * The key held is a free trial the service made for this computer (not a purchased licence).
   * The service decides when it ends, so deleting local files does not restart it.
   */
  trial?: boolean
  /** When the service says the trial ends (ms since epoch). */
  trialEndsAt?: number | null
}

export type LicenseStatus =
  | 'trial' // no key yet, trial running
  | 'trial-expired' // no key, trial over
  | 'active' // key confirmed recently
  | 'offline' // key confirmed before, service unreachable, still inside the grace period
  | 'needs-check' // key confirmed long ago and the grace period passed
  | 'wrong-version' // key covers an older major version than this app
  | 'revoked'

export interface LicenseSnapshot {
  status: LicenseStatus
  /** Whole days left of the trial (0 once it ends); null when a key is in use. */
  trialDaysLeft: number | null
  /** Whole days left of the offline grace period, when relevant. */
  graceDaysLeft: number | null
  keyMasked: string
  credits: number | null
  /** AI features are set to use PulsoClip credits. */
  useCredits: boolean
  /** Features that need the licence may run. */
  entitled: boolean
  /** The app should lock when entitled is false (only when enforcement is on). */
  enforced: boolean
  /** This copy runs on the free trial the service gave it. */
  isTrial: boolean
}

export function appMajor(version: string): number {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  return Number.isFinite(major) ? major : 0
}

export function newLicenseState(deviceId: string, now: number): LicenseState {
  return {
    deviceId, trialStartedAt: now, hasKey: false, instanceId: null, licensedMajor: null,
    lastValidatedAt: null, revoked: false, credits: null
  }
}

export function evaluateLicense(
  state: LicenseState,
  now: number,
  appVersion: string,
  maskedKey = '',
  enforced: boolean = LICENSE_ENFORCED
): LicenseSnapshot {
  const base = { keyMasked: maskedKey, credits: state.credits, enforced, useCredits: state.hasKey && state.useCredits === true, isTrial: false }
  if (state.hasKey && state.trial) {
    // A trial made by the service: its end date comes from the service, so it counts even offline.
    const endsAt = state.trialEndsAt ?? 0
    const running = endsAt > now && !state.revoked
    return {
      ...base, isTrial: true, status: running ? 'trial' : 'trial-expired', trialDaysLeft: running ? Math.ceil((endsAt - now) / DAY_MS) : 0,
      graceDaysLeft: null, entitled: running
    }
  }
  if (!state.hasKey) {
    const left = Math.max(0, Math.ceil(TRIAL_DAYS - (now - state.trialStartedAt) / DAY_MS))
    const running = left > 0
    return {
      ...base, status: running ? 'trial' : 'trial-expired', trialDaysLeft: left, graceDaysLeft: null,
      entitled: running, credits: null
    }
  }
  const lock = (status: LicenseStatus): LicenseSnapshot =>
    ({ ...base, status, trialDaysLeft: null, graceDaysLeft: null, entitled: false })
  if (state.revoked) return lock('revoked')
  if (state.licensedMajor !== null && appMajor(appVersion) > state.licensedMajor) return lock('wrong-version')
  if (state.lastValidatedAt === null) return lock('needs-check')
  const age = now - state.lastValidatedAt
  if (age < REVALIDATE_HOURS * 3_600_000) {
    return { ...base, status: 'active', trialDaysLeft: null, graceDaysLeft: null, entitled: true }
  }
  const graceLeft = Math.ceil(OFFLINE_GRACE_DAYS - age / DAY_MS)
  if (graceLeft > 0) {
    return { ...base, status: 'offline', trialDaysLeft: null, graceDaysLeft: graceLeft, entitled: true }
  }
  return lock('needs-check')
}

/** True when the app should check the key with the service now. */
export function shouldRevalidate(state: LicenseState, now: number): boolean {
  if (!state.hasKey) return false
  return state.lastValidatedAt === null || now - state.lastValidatedAt >= REVALIDATE_HOURS * 3_600_000
}

/** Short Spanish text for each state, shown in Settings and in the top bar. */
export function licenseMessage(snapshot: LicenseSnapshot): string {
  switch (snapshot.status) {
    case 'trial': return `Prueba gratis: te quedan ${snapshot.trialDaysLeft} ${snapshot.trialDaysLeft === 1 ? 'día' : 'días'}.${snapshot.isTrial ? ' Incluye un par de videos cortos y una miniatura con IA. Los videos exportados llevan una pequeña marca «Hecho con PulsoClip».' : ''}`
    case 'trial-expired': return 'Tu prueba gratis terminó. Activa una licencia para seguir.'
    case 'active': return 'Licencia activa.'
    case 'offline': return `Sin conexión con el servicio. Puedes seguir ${snapshot.graceDaysLeft} ${snapshot.graceDaysLeft === 1 ? 'día' : 'días'} más sin internet.`
    case 'needs-check': return 'Conéctate a internet para volver a verificar tu licencia.'
    case 'wrong-version': return 'Tu licencia cubre una versión anterior de PulsoClip. Actualiza tu licencia para esta versión.'
    case 'revoked': return 'Esta licencia fue desactivada (por reembolso o uso indebido). Escribe a soporte si es un error.'
  }
}

/** What the licence service answers; the client maps these to messages. */
export type LicenseErrorCode =
  | 'invalid_key' | 'limit_reached' | 'revoked' | 'wrong_version' | 'rate_limited' | 'unavailable' | 'trial_expired'

export function licenseErrorMessage(code: LicenseErrorCode): string {
  switch (code) {
    case 'invalid_key': return 'Esa clave no es válida. Revisa que la hayas copiado completa.'
    case 'limit_reached': return 'Esta clave ya está activa en 2 computadores. Desactívala en uno de ellos para usarla aquí.'
    case 'revoked': return 'Esta licencia fue desactivada. Escribe a soporte si crees que es un error.'
    case 'wrong_version': return 'Esta clave es de una versión anterior de PulsoClip.'
    case 'rate_limited': return 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.'
    case 'trial_expired': return 'Tu prueba gratis terminó. Activa una licencia para seguir.'
    case 'unavailable': return 'No se pudo contactar el servicio de licencias. Revisa tu conexión e inténtalo de nuevo.'
  }
}

/** True when the app must stop and ask for a licence: enforcement is on and nothing entitles this copy to run. */
export function isLocked(snapshot: Pick<LicenseSnapshot, 'enforced' | 'entitled'>): boolean {
  return snapshot.enforced && !snapshot.entitled
}

/** What to tell a person whose copy is locked, in plain Spanish. */
export function lockedMessage(snapshot: LicenseSnapshot): { title: string; body: string } {
  switch (snapshot.status) {
    case 'trial-expired':
      return { title: 'Tu prueba gratis terminó', body: 'Compra una licencia para seguir usando PulsoClip, o escribe tu clave si ya la tienes.' }
    case 'revoked':
      return { title: 'Esta licencia ya no está activa', body: 'Fue reembolsada o desactivada. Si crees que es un error, escribe a support@pulsoclip.online.' }
    case 'wrong-version':
      return { title: 'Esta licencia es de otra versión', body: 'Tu licencia cubre una versión anterior de PulsoClip. Compra la licencia de esta versión para seguir.' }
    case 'needs-check':
      return { title: 'Hay que verificar tu licencia', body: 'PulsoClip no pudo confirmar tu licencia en varios días. Conéctate a internet y pulsa Verificar ahora.' }
    default:
      return { title: 'Activa PulsoClip', body: 'Escribe tu clave de licencia para continuar.' }
  }
}
