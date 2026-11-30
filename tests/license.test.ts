import { describe, expect, it, vi } from 'vitest'
import {
  LICENSE_ENFORCED, OFFLINE_GRACE_DAYS, TRIAL_DAYS, evaluateLicense, isLicenseKeyFormat, isLocked, lockedMessage, maskLicenseKey, newLicenseState, shouldRevalidate,
  type LicenseState
} from '../src/shared/license'
import { createLicenseClient, LicenseError, type LicenseStore } from '../src/main/licenseClient'

const DAY = 86_400_000
const KEY = 'PULSO-ABCDE-12345-FGHIJ-67890'

describe('licence rules', () => {
  it('accepts well-formed keys however they were pasted', () => {
    expect(isLicenseKeyFormat(KEY)).toBe(true)
    expect(isLicenseKeyFormat('  pulso-abcde-12345-fghij-67890 \n')).toBe(true)
    expect(isLicenseKeyFormat('PULSO-ABCDE-12345')).toBe(false)
    expect(isLicenseKeyFormat('')).toBe(false)
  })
  it('masks the middle of a key', () => {
    expect(maskLicenseKey(KEY)).toBe('PULSO-•••••-•••••-•••••-67890')
    expect(maskLicenseKey('nonsense')).toBe('')
  })

  it('counts the trial down and ends it', () => {
    const state = newLicenseState('device', 0)
    expect(evaluateLicense(state, 0, '1.0.0')).toMatchObject({ status: 'trial', trialDaysLeft: TRIAL_DAYS, entitled: true })
    expect(evaluateLicense(state, (TRIAL_DAYS - 1) * DAY + 1000, '1.0.0')).toMatchObject({ status: 'trial', trialDaysLeft: 1 })
    expect(evaluateLicense(state, TRIAL_DAYS * DAY, '1.0.0')).toMatchObject({ status: 'trial-expired', trialDaysLeft: 0, entitled: false })
  })

  const keyed = (over: Partial<LicenseState> = {}): LicenseState =>
    ({ ...newLicenseState('device', 0), hasKey: true, instanceId: 'inst', licensedMajor: 1, lastValidatedAt: 1000, credits: 300, ...over })

  it('trusts a recent check, then an offline grace period, then asks to reconnect', () => {
    const state = keyed()
    expect(evaluateLicense(state, 1000 + 3_600_000, '1.2.0')).toMatchObject({ status: 'active', entitled: true, credits: 300 })
    expect(evaluateLicense(state, 1000 + 3 * DAY, '1.2.0')).toMatchObject({ status: 'offline', entitled: true })
    expect(evaluateLicense(state, 1000 + OFFLINE_GRACE_DAYS * DAY, '1.2.0')).toMatchObject({ status: 'needs-check', entitled: false })
  })
  it('locks revoked keys and keys from an older major version', () => {
    expect(evaluateLicense(keyed({ revoked: true }), 2000, '1.0.0').status).toBe('revoked')
    expect(evaluateLicense(keyed(), 2000, '2.0.0')).toMatchObject({ status: 'wrong-version', entitled: false })
    expect(evaluateLicense(keyed({ licensedMajor: null }), 2000, '9.0.0').status).toBe('active')
  })
  it('reports whether enforcement is on, and never locks when it is off', () => {
    expect(evaluateLicense(newLicenseState('d', 0), 99 * DAY, '1.0.0', '', false).enforced).toBe(false)
    expect(evaluateLicense(newLicenseState('d', 0), 99 * DAY, '1.0.0').enforced).toBe(LICENSE_ENFORCED)
  })
  it('re-checks daily and only when there is a key', () => {
    expect(shouldRevalidate(newLicenseState('d', 0), 5 * DAY)).toBe(false)
    expect(shouldRevalidate(keyed(), 1000 + 3_600_000)).toBe(false)
    expect(shouldRevalidate(keyed(), 1000 + DAY)).toBe(true)
  })
})

describe('licence client', () => {
  function setup(request: typeof fetch, startAt = 1_000_000) {
    let saved: { state: LicenseState; key: string } | null = null
    const store: LicenseStore = { read: () => saved, write: (v) => { saved = v } }
    let time = startAt
    const client = createLicenseClient({
      api: 'https://api.test', store, request, now: () => time, appVersion: '1.0.0', deviceName: 'PC', newDeviceId: () => 'device-1',
      machineId: () => 'a'.repeat(64)
    })
    return { client, saved: () => saved, advance: (ms: number) => { time += ms } }
  }

  it('starts a trial on first use and remembers it', () => {
    const { client, saved } = setup(vi.fn())
    expect(client.snapshot()).toMatchObject({ status: 'trial', trialDaysLeft: TRIAL_DAYS })
    expect(saved()?.state.deviceId).toBe('device-1')
  })

  it('activates a key and keeps its credits', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ instanceId: 'inst-1', licensedMajor: 1, credits: 300 }))
    const { client } = setup(request)
    const snapshot = await client.activate(' pulso-abcde-12345-fghij-67890 ')
    expect(snapshot).toMatchObject({ status: 'active', credits: 300, keyMasked: 'PULSO-•••••-•••••-•••••-67890' })
    const [url, init] = request.mock.calls[0]
    expect(url).toBe('https://api.test/v1/licenses/activate')
    expect(JSON.parse(init.body)).toEqual({ key: KEY, deviceId: 'device-1', deviceName: 'PC', appVersion: '1.0.0' })
  })

  it('maps service errors to codes and rejects malformed keys without a request', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ error: 'limit_reached' }, { status: 409 }))
    const { client } = setup(request)
    await expect(client.activate('nope')).rejects.toMatchObject({ code: 'invalid_key' })
    expect(request).not.toHaveBeenCalled()
    await expect(client.activate(KEY)).rejects.toMatchObject({ code: 'limit_reached' })
    request.mockRejectedValue(new Error('offline'))
    await expect(client.activate(KEY)).rejects.toBeInstanceOf(LicenseError)
    await expect(client.activate(KEY)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('keeps working offline after a failed re-check, and locks when the service revokes the key', async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ instanceId: 'inst-1', licensedMajor: 1, credits: 10 }))
    const { client, advance } = setup(request)
    await client.activate(KEY)
    advance(2 * DAY)
    request.mockRejectedValueOnce(new Error('offline'))
    expect((await client.refresh()).status).toBe('offline')
    request.mockResolvedValueOnce(Response.json({ error: 'revoked' }, { status: 403 }))
    expect((await client.refresh(true)).status).toBe('revoked')
  })

  it('does not call the service before a re-check is due', async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ instanceId: 'inst-1', licensedMajor: 1, credits: 10 }))
    const { client, advance } = setup(request)
    await client.activate(KEY)
    advance(3_600_000)
    await client.refresh()
    expect(request).toHaveBeenCalledTimes(1)
    advance(DAY)
    request.mockResolvedValueOnce(Response.json({ credits: 7 }))
    expect((await client.refresh()).credits).toBe(7)
  })

  it('deactivates, freeing the key, and returns to the trial state', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ instanceId: 'inst-1', licensedMajor: 1, credits: 10 }))
      .mockResolvedValueOnce(Response.json({ ok: true }))
    const { client, saved } = setup(request)
    await client.activate(KEY)
    const snapshot = await client.deactivate()
    expect(snapshot.keyMasked).toBe('')
    expect(saved()?.key).toBe('')
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ key: KEY, instanceId: 'inst-1' })
  })
})

describe('locking the app', () => {
  const trialOver = (enforced: boolean) => evaluateLicense(newLicenseState('d', 0), TRIAL_DAYS * DAY, '1.0.0', '', enforced)

  it('locks only when enforcement is on and nothing entitles the copy to run', () => {
    expect(isLocked(trialOver(true))).toBe(true)
    expect(isLocked(trialOver(false))).toBe(false)
    expect(isLocked(evaluateLicense(newLicenseState('d', 0), DAY, '1.0.0', '', true))).toBe(false) // trial still running
  })

  it('says what to do in each locked state', () => {
    expect(lockedMessage(trialOver(true)).title).toMatch(/prueba/i)
    const revoked = evaluateLicense({ ...newLicenseState('d', 0), hasKey: true, instanceId: 'i', revoked: true }, 1, '1.0.0', 'k', true)
    expect(lockedMessage(revoked).title).toMatch(/ya no está activa/)
    expect(lockedMessage({ ...trialOver(true), status: 'needs-check' }).body).toMatch(/internet/)
  })
})

describe('free trial held by the service (app side)', () => {
  function setup(request: typeof fetch, startAt = 1_000_000) {
    let saved: { state: LicenseState; key: string } | null = null
    const store: LicenseStore = { read: () => saved, write: (v) => { saved = v } }
    let time = startAt
    const client = createLicenseClient({
      api: 'https://api.test', store, request, now: () => time, appVersion: '1.0.0', deviceName: 'PC', newDeviceId: () => 'device-1', machineId: () => 'b'.repeat(64)
    })
    return { client, saved: () => saved, advance: (ms: number) => { time += ms }, at: () => time }
  }
  const granted = (endsAt: number) => Response.json({ key: 'PULSO-AAAAA-BBBBB-CCCCC-DDDDD', instanceId: 'inst-t', licensedMajor: 1, credits: 120, trialEndsAt: endsAt })

  it('asks the service for the trial, keeps its key and shows the days the service counts', async () => {
    const request = vi.fn().mockResolvedValue(granted(1_000_000 + 15 * DAY))
    const { client, saved } = setup(request)
    const snapshot = await client.ensureTrial()
    expect(snapshot).toMatchObject({ status: 'trial', isTrial: true, trialDaysLeft: 15, entitled: true, credits: 120, useCredits: true })
    expect(request.mock.calls[0][0]).toBe('https://api.test/v1/trial/start')
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ machineId: 'b'.repeat(64), deviceId: 'device-1', deviceName: 'PC', appVersion: '1.0.0' })
    expect(saved()?.key).toBe('PULSO-AAAAA-BBBBB-CCCCC-DDDDD')
  })

  it('locks when the service says this computer already used its trial, even with fresh local files', async () => {
    const { client, at } = setup(vi.fn().mockResolvedValue(Response.json({ expired: true, trialEndsAt: 1_000_000 - DAY })))
    const snapshot = await client.ensureTrial()
    expect(snapshot).toMatchObject({ status: 'trial-expired', entitled: false, isTrial: false })
    expect(at()).toBeGreaterThan(0)
  })

  it('keeps the local trial running when the service cannot be reached, and asks again later', async () => {
    const request = vi.fn().mockRejectedValue(new Error('offline'))
    const { client } = setup(request)
    expect((await client.ensureTrial()).status).toBe('trial')
    request.mockResolvedValueOnce(granted(1_000_000 + 12 * DAY))
    expect(await client.ensureTrial()).toMatchObject({ isTrial: true, trialDaysLeft: 12 })
  })

  it('counts down with the clock and ends on the date the service gave, offline included', async () => {
    const { client, advance } = setup(vi.fn().mockResolvedValue(granted(1_000_000 + 15 * DAY)))
    await client.ensureTrial()
    advance(10 * DAY)
    expect(client.snapshot()).toMatchObject({ status: 'trial', trialDaysLeft: 5 })
    advance(5 * DAY)
    expect(client.snapshot()).toMatchObject({ status: 'trial-expired', entitled: false })
  })

  it('locks when a re-check says the trial is over, and re-registers when the trial key was replaced', async () => {
    const request = vi.fn().mockResolvedValueOnce(granted(1_000_000 + 15 * DAY))
    const { client, advance, saved } = setup(request)
    await client.ensureTrial()
    advance(2 * DAY)
    request.mockResolvedValueOnce(Response.json({ error: 'invalid_key' }, { status: 404 }))
    request.mockResolvedValueOnce(Response.json({ key: 'PULSO-EEEEE-FFFFF-GGGGG-HHHHH', instanceId: 'inst-new', licensedMajor: 1, credits: 90, trialEndsAt: 1_000_000 + 15 * DAY }))
    const again = await client.refresh(true)
    expect(again).toMatchObject({ isTrial: true, status: 'trial', credits: 90 })
    expect(saved()?.key).toBe('PULSO-EEEEE-FFFFF-GGGGG-HHHHH')
    advance(DAY)
    request.mockResolvedValueOnce(Response.json({ error: 'trial_expired' }, { status: 403 }))
    expect((await client.refresh(true)).status).toBe('trial-expired')
  })

  it('leaves the trial behind when a purchased key is activated', async () => {
    const request = vi.fn().mockResolvedValueOnce(granted(1_000_000 + 15 * DAY))
    const { client } = setup(request)
    await client.ensureTrial()
    request.mockResolvedValueOnce(Response.json({ instanceId: 'inst-real', licensedMajor: 1, credits: 100 }))
    const snapshot = await client.activate('PULSO-ABCDE-12345-FGHIJ-67890')
    expect(snapshot).toMatchObject({ status: 'active', isTrial: false, credits: 100, trialDaysLeft: null })
  })
})
