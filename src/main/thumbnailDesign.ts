import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, extname } from 'node:path'
import type { Clip, ContentRegion, Project, ThumbnailDraft } from '@shared/types'
import { validContentRegion } from '@shared/contentRegion'
import { playedRanges } from '@shared/captionTranslation'
import { TimeMap } from '@shared/tighten'
import { extractThumbnail } from './pipeline/ffmpeg'
import { chatJSON } from './pipeline/openai'
import { getAnalysisCredential, getBrandingSettings, getModelPreferences } from './settings'

/**
 * The part of the source frame the clip actually shows. When the streamer's camera was removed
 * (a game area was chosen, or the layout is content-only), thumbnails come from that area only,
 * so the cover matches the clip instead of bringing the camera back.
 */
export function thumbnailRegion(clip: Clip): ContentRegion | null {
  if (validContentRegion(clip.edit.gameRegion, true)) return clip.edit.gameRegion
  const content = clip.visualLayout?.panels?.content
  if (clip.edit.compositionPreference === 'content-only' && validContentRegion(content, true)) return content
  return null
}

export async function designThumbnail(project: Project, clip: Clip): Promise<ThumbnailDraft> {
  const map = new TimeMap(playedRanges(clip, project.transcript))
  if (!map.outputDuration) throw new Error('El clip no tiene fotogramas disponibles.')
  const dir = await mkdtemp(join(tmpdir(), 'pulsoclip-cover-'))
  try {
    const frames: string[] = []
    for (const fraction of [.15, .5, .82]) {
      const file = join(dir, frames.length + '.jpg')
      await extractThumbnail(project.video.path, map.toSource(map.outputDuration * fraction), file, 1280, thumbnailRegion(clip))
      frames.push('data:image/jpeg;base64,' + (await readFile(file)).toString('base64'))
    }
    const credential = getAnalysisCredential()
    if (!credential) throw new Error('Configura una conexión de IA en Ajustes (clave de OpenAI o créditos de PulsoClip) para elegir el fotograma y el titular.')
    const answer = await chatJSON<{ selected: number; headline: string }>(credential, getModelPreferences().analysisModel, [{ role: 'user', content: [
      { type: 'text', text: 'Choose the strongest YouTube thumbnail from these three frames (0, 1, 2). Write a truthful Spanish headline of up to six words based on the visible action and clip title. Title: ' + clip.title.slice(0, 300) },
      ...frames.map(url => ({ type: 'image_url' as const, image_url: { url } }))
    ] }], 'thumbnail_pick', { type: 'object', properties: { selected: { type: 'integer', enum: [0, 1, 2] }, headline: { type: 'string' } },
      required: ['selected', 'headline'], additionalProperties: false })
    if (![0, 1, 2].includes(answer.selected) || typeof answer.headline !== 'string') throw new Error('La IA devolvió una propuesta de portada inválida.')
    return { frames, selected: answer.selected, headline: answer.headline.trim().slice(0, 100), logo: await brandingLogoDataUrl() }
  } finally { await rm(dir, { recursive: true, force: true }) }
}

/** The channel logo from the branding settings as a data URL, or null. */
export async function brandingLogoDataUrl(): Promise<string | null> {
  const branding = getBrandingSettings()
  if (!branding.enabled || !branding.imagePath) return null
  const mime = ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' } as Record<string, string>)[extname(branding.imagePath).toLowerCase()]
  if (!mime) return null
  return readFile(branding.imagePath).then(bytes => 'data:' + mime + ';base64,' + bytes.toString('base64')).catch(() => null)
}
