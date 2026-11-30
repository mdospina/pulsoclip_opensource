import type { Composition, ContentRegion } from '@shared/types'
import { contentRegionPixels, detailPanelGeometry } from '@shared/contentRegion'
import { compositionPixels } from '@shared/composition'

/** One decoded stream, bounded branches, identical fit geometry to the preview. */
/** `image` is the label of an already scaled picture stream used when mode is 'image'. */
export interface CompositionBackground { mode?: 'black' | 'blur' | 'color' | 'image'; color?: string; image?: string }

export function compositionGraph(
  input: string, output: string, prefix: string, source: { width: number; height: number },
  width: number, height: number, composition: Composition, background?: CompositionBackground
): string {
  const layers = compositionPixels(composition, source, width, height)
  if (!layers.length) throw new Error('Invalid composition')
  // A picture background does not read the video, so its base needs no copy of the input.
  const picture = background?.mode === 'image' && Boolean(background.image)
  const parts = [`[${input}]split=${layers.length + (picture ? 0 : 1)}${picture ? '' : `[${prefix}BaseInput]`}${layers.map((_, i) => `[${prefix}Input${i}]`).join('')}`,
    compositionBase(`${prefix}BaseInput`, `${prefix}Base`, width, height, background)]
  for (const [i, { source: s, target: d }] of layers.entries()) {
    parts.push(`[${prefix}Input${i}]crop=${s.width}:${s.height}:${s.x}:${s.y},scale=${d.width}:${d.height}:flags=lanczos,setsar=1[${prefix}Layer${i}]`)
    parts.push(`[${i === 0 ? `${prefix}Base` : `${prefix}Out${i - 1}`}][${prefix}Layer${i}]overlay=${d.x}:${d.y}:eof_action=pass[${i === layers.length - 1 ? output : `${prefix}Out${i}`}]`)
  }
  return parts.join(';')
}

/** Identical fit/overview graph for final exports and the model's review images. */
export function fitRegionGraph(
  input: string, output: string, prefix: string, source: { width: number; height: number },
  width: number, height: number, region?: ContentRegion, overview = false
): string {
  const pixels = region ? contentRegionPixels(region, source.width, source.height) : null
  const crop = pixels ? `crop=${pixels.width}:${pixels.height}:${pixels.x}:${pixels.y},` : ''
  const fit = (h: number): string => `scale=${width}:${h}:force_original_aspect_ratio=decrease:flags=lanczos,pad=${width}:${h}:(ow-iw)/2:(oh-ih)/2:color=black`
  if (!overview || !pixels) return `[${input}]${crop}${fit(height)}[${output}]`
  const panels = detailPanelGeometry(height)
  const stroke = Math.max(2, Math.round(source.width / 320))
  return `[${input}]split=2[${prefix}Context][${prefix}Detail];` +
    `[${prefix}Context]drawbox=x=${pixels.x}:y=${pixels.y}:w=${pixels.width}:h=${pixels.height}:color=0x60a5fa:t=${stroke},` +
    `${fit(panels.overviewHeight)},pad=${width}:${height}:0:0:color=black[${prefix}Base];` +
    `[${prefix}Detail]${crop}${fit(panels.detailHeight)}[${prefix}Inset];` +
    `[${prefix}Base][${prefix}Inset]overlay=0:${panels.detailTop}[${output}]`
}

/**
 * The canvas the layers sit on. Black is a flat fill; blur is a dimmed,
 * enlarged copy of the video, drawn small and scaled up so it stays cheap.
 */
function compositionBase(input: string, output: string, width: number, height: number, background?: CompositionBackground): string {
  if (background?.mode === 'image' && background.image) return `[${background.image}]null[${output}]`
  if (background?.mode === 'blur') {
    const w = Math.max(2, Math.round(width / 16) * 2)
    const h = Math.max(2, Math.round(height / 16) * 2)
    return `[${input}]scale=${w}:${h}:force_original_aspect_ratio=increase:flags=bilinear,crop=${w}:${h},gblur=sigma=4:steps=2,` +
      `scale=${width}:${height}:flags=bicubic,eq=brightness=-0.18:saturation=1.1,setsar=1[${output}]`
  }
  const hex = background?.mode === 'color' && /^#[0-9a-fA-F]{6}$/.test(background.color ?? '')
    ? `0x${background.color!.slice(1)}` : 'black'
  // Colour the 2x2 seed before padding: a full-frame drawbox fill costs a
  // per-pixel blend of every output frame (~0.4 s per second of 1080x1920).
  return `[${input}]scale=2:2,drawbox=color=${hex}:t=fill,pad=${width}:${height}:0:0:color=${hex}[${output}]`
}
