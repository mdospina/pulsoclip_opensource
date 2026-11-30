import { describe, expect, it } from 'vitest'
import { brandingForExport } from '../src/shared/trialWatermark'
import type { BrandingSettings } from '../src/shared/types'

const own = { enabled: true, imagePath: '/me/logo.png', position: 'bottom-right', opacity: 0.5, scale: 0.1, colors: {} } as unknown as BrandingSettings

describe('trial watermark', () => {
  it('replaces the own logo with the label while the trial lasts', () => {
    const out = brandingForExport(own, { isTrial: true, enforced: true }, '/app/brand/made.png')
    expect(out).toMatchObject({ enabled: true, imagePath: '/app/brand/made.png', position: 'top-left' })
    expect(out.opacity).toBeGreaterThan(0.8)
    expect(out.colors).toBe(own.colors)
  })
  it('turns the label on even when the person had no branding', () => {
    expect(brandingForExport({ ...own, enabled: false, imagePath: null }, { isTrial: true, enforced: true }, '/x.png').enabled).toBe(true)
  })
  it('leaves purchased licences, development builds and a missing image alone', () => {
    expect(brandingForExport(own, { isTrial: false, enforced: true }, '/x.png')).toBe(own)
    expect(brandingForExport(own, { isTrial: true, enforced: false }, '/x.png')).toBe(own)
    expect(brandingForExport(own, { isTrial: true, enforced: true }, null)).toBe(own)
  })
})
