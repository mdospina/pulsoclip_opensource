import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { getUiLanguage } from './settings'

/** The "Made with PulsoClip" label image (in the app's language) added to trial exports, or null if it is missing. */
export function trialWatermarkPath(): string | null {
  const name = `made-with-pulsoclip-${getUiLanguage() === 'es' ? 'es' : 'en'}.png`
  const base = app.isPackaged ? join(process.resourcesPath, 'brand') : join(app.getAppPath(), 'resources', 'brand')
  const path = join(base, name)
  return existsSync(path) ? path : null
}
