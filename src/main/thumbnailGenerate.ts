import type { ThumbnailGenerateRequest } from '@shared/types'
import { thumbnailSize } from '@shared/thumbnailFormat'

/**
 * AI cover art. The Codex step only picks a frame and a headline; the polished
 * look of a ChatGPT thumbnail (bold lettering, saturated colour, arrows, a
 * composed scene) comes from an image model, so this asks OpenAI's
 * gpt-image-1 to redraw the chosen frame as a thumbnail. It needs a real
 * OpenAI API key: ChatGPT sign-in has no image API.
 */

/**
 * OpenAI renames its image models from time to time (gpt-image-1 no longer exists
 * on current accounts). Sunburst favours editing precision, which is what a
 * thumbnail built from a real frame needs; Flare is the fast one. OpenAI's docs
 * say to use the 2.6 generation for new integrations. Older names are
 * kept as fallbacks, tried in order when a model is reported as missing.
 */
export const IMAGE_MODELS = ['gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-1.5', 'gpt-image-1'] as const
export const IMAGE_MODEL = IMAGE_MODELS[0]
let workingModel: string | null = null

/** The provider says the model name is unknown, retired, or not open to this account. */
export function isMissingModel(status: number, reason: string): boolean {
  return (status === 400 || status === 404) && /model/i.test(reason) &&
    /(does not exist|not found|unknown|invalid|not available|no access|do(es)? not have access)/i.test(reason)
}
export const IMAGE_ENDPOINT = 'https://api.openai.com/v1/images/edits'
const MAX_INPUT_BYTES = 12_000_000
const TIMEOUT_MS = 3 * 60_000

/** Bytes and MIME type of a `data:image/...;base64,` URL, or null if it is anything else. */
export function parseImageDataUrl(url: string): { bytes: Buffer; mime: string } | null {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(url)
  if (!match) return null
  const bytes = Buffer.from(match[2], 'base64')
  return bytes.length > 0 && bytes.length <= MAX_INPUT_BYTES ? { bytes, mime: match[1] } : null
}

export function thumbnailPrompt(request: Pick<ThumbnailGenerateRequest, 'headline' | 'notes' | 'aspect'> & { hasLogo: boolean; title: string }): string {
  const format = request.aspect === 'portrait' ? 'vertical 9:16 (YouTube Shorts / Reels cover)' : 'horizontal 16:9 (YouTube thumbnail)'
  return [
    `Design a high click-through ${format} thumbnail in the style of the top gaming and news channels.`,
    'The first image is the real frame the thumbnail must be built from: keep the game, scene, vehicles and characters in it recognisable and truthful. Enhance it (sharper, richer, more saturated, dramatic lighting) instead of inventing a different scene.',
    request.hasLogo ? 'The second image is the channel logo: place it, unchanged, in the top-right corner.' : '',
    `Write this headline exactly, spelled exactly like this, in huge thick bold letters with a bright yellow and white fill, a strong coloured outline and a soft shadow: "${request.headline}". Make it the biggest element, easy to read on a phone.`,
    'Add one or two bold arrows or glows pointing at the main subject. Keep the composition clean, with a clear focal point and no other text.',
    'Keep the headline, the logo and every important element at least 6% away from all four edges: the platforms crop the borders and draw their own buttons over the corners.',
    `Video title, for context only (do not write it): ${request.title}`,
    request.notes ? `Extra direction from the creator: ${request.notes}` : ''
  ].filter(Boolean).join('\n')
}

export async function generateAiThumbnail(
  apiKey: string,
  title: string,
  request: ThumbnailGenerateRequest,
  logo: string | null,
  send: typeof fetch = fetch,
  /** When set, the request goes to PulsoClip's service instead of OpenAI. */
  cloud: { base: string; instanceId: string } | null = null
): Promise<string> {
  if (!apiKey) throw new Error('Guarda una clave de OpenAI API en Ajustes: el inicio de sesión de ChatGPT no incluye generación de imágenes.')
  const frame = parseImageDataUrl(request.frame)
  if (!frame) throw new Error('El fotograma elegido no es una imagen válida.')
  const headline = request.headline.trim().slice(0, 100)
  if (!headline) throw new Error('Escribe un titular para la miniatura.')
  const logoImage = logo ? parseImageDataUrl(logo) : null
  const aspect = request.aspect === 'portrait' ? 'portrait' : 'landscape'

  const form = new FormData()
  form.set('quality', request.quality === 'high' ? 'high' : 'medium')
  form.set('n', '1')
  form.set('prompt', thumbnailPrompt({ headline, notes: request.notes?.trim().slice(0, 400), aspect, hasLogo: Boolean(logoImage), title: title.slice(0, 200) }))
  const attach = (image: { bytes: Buffer; mime: string }, name: string): void => {
    form.append('image[]', new Blob([new Uint8Array(image.bytes)], { type: image.mime }), name + (image.mime === 'image/png' ? '.png' : image.mime === 'image/webp' ? '.webp' : '.jpg'))
  }
  attach(frame, 'frame')
  if (logoImage) attach(logoImage, 'logo')

  // PulsoClip's service picks the model itself; with an own key the known names are tried in turn.
  const candidates: string[] = cloud ? [IMAGE_MODEL] : [...(workingModel ? [workingModel] : []), ...IMAGE_MODELS.filter(m => m !== workingModel)]
  let response: Response | null = null
  for (const [index, model] of candidates.entries()) {
    form.set('model', model)
    form.set('size', thumbnailSize(model, aspect))
    try {
      response = await send(cloud ? `${cloud.base}/images/edits` : IMAGE_ENDPOINT, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey.trim()}`, ...(cloud ? { 'X-Pulso-Instance': cloud.instanceId } : {}) },
        body: form,
        signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error'
      })
    } catch (error) {
      const cause = (error as { cause?: { code?: string; message?: string } }).cause
      const detail = [cause?.code, cause?.message].filter(Boolean).join(': ') || (error instanceof Error ? error.message : String(error))
      throw new Error('No se pudo contactar con OpenAI (' + detail + ').', { cause: error })
    }
    if (response.ok) { if (!cloud) workingModel = model; break }
    const body = await response.clone().json().catch(() => null) as { error?: { message?: string } } | null
    if (index < candidates.length - 1 && isMissingModel(response.status, body?.error?.message ?? '')) continue
    break
  }
  if (!response) throw new Error('No se pudo contactar con OpenAI.')
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null
    const reason = body?.error?.message ?? ''
    if (response.status === 401) throw new Error('OpenAI rechazó la clave de API. Revísala en Ajustes.')
    if (isMissingModel(response.status, reason)) {
      throw new Error('OpenAI no reconoce ninguno de los modelos de imagen conocidos (' + candidates.join(', ') + '). Es probable que haya cambiado sus nombres: revisa platform.openai.com/docs/guides/image-generation. ' + reason)
    }
    if (response.status === 403 || /verif/i.test(reason)) {
      throw new Error('OpenAI exige verificar tu organización para usar los modelos de imagen (platform.openai.com → Settings → Organization → Verify). ' + reason)
    }
    if (response.status === 429 || body?.error?.code === 'billing_hard_limit_reached') throw new Error('OpenAI: sin saldo o demasiadas peticiones. ' + reason)
    throw new Error(`OpenAI devolvió HTTP ${response.status}${reason ? ': ' + reason : ''}`)
  }
  const result = await response.json() as { data?: { b64_json?: string }[] }
  const b64 = result.data?.[0]?.b64_json
  if (!b64) throw new Error('OpenAI no devolvió ninguna imagen.')
  return 'data:image/png;base64,' + b64
}
