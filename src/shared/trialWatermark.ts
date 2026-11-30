import type { BrandingSettings } from './types'

/** The share of the video's width the "Made with PulsoClip" label takes. */
const TRIAL_WATERMARK_SCALE = 0.34

/**
 * Videos exported during the free trial carry a small "Made with PulsoClip" label: it tells viewers what made
 * the clip and is how the app spreads. It replaces the person's own logo while the trial lasts. A purchased
 * licence, or a build that does not enforce licences (development), exports with the person's own branding.
 */
export function brandingForExport(
  own: BrandingSettings,
  licence: { isTrial: boolean; enforced: boolean },
  trialWatermarkPath: string | null
): BrandingSettings {
  if (!licence.enforced || !licence.isTrial || !trialWatermarkPath) return own
  return { ...own, enabled: true, imagePath: trialWatermarkPath, position: 'top-left', opacity: 0.92, scale: TRIAL_WATERMARK_SCALE }
}
