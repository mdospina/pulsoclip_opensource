/**
 * Shapes a thumbnail must have. YouTube thumbnails are 16:9 and a Shorts or Reels
 * cover is 9:16. The image models draw in whatever size they are given, and older
 * ones only offer 3:2 and 2:3, so the app asks for the right shape when the model
 * allows it and crops to it otherwise.
 */

export type ThumbnailAspect = 'landscape' | 'portrait'

export const ASPECT_RATIO: Record<ThumbnailAspect, number> = { landscape: 16 / 9, portrait: 9 / 16 }

/** Both are multiples of 16 with the exact aspect, which the newer models accept as custom sizes. */
const EXACT_SIZES: Record<ThumbnailAspect, string> = { landscape: '1536x864', portrait: '864x1536' }
/** The only sizes the first GPT Image models offer. */
const LEGACY_SIZES: Record<ThumbnailAspect, string> = { landscape: '1536x1024', portrait: '1024x1536' }

/** The size to ask this model for. GPT Image 2 and later take custom sizes; earlier ones do not. */
export function thumbnailSize(model: string, aspect: ThumbnailAspect): string {
  return /^gpt-image-(?:[2-9]|\d{2,})/.test(model) ? EXACT_SIZES[aspect] : LEGACY_SIZES[aspect]
}

export interface CropRect { sx: number; sy: number; sw: number; sh: number }

/**
 * The centred area of a picture that has the target aspect, or the whole picture
 * when it is already within 1% of it.
 */
export function coverCrop(width: number, height: number, aspect: ThumbnailAspect): CropRect {
  const target = ASPECT_RATIO[aspect]
  const current = width / height
  if (!(width > 0 && height > 0) || Math.abs(current / target - 1) < 0.01) return { sx: 0, sy: 0, sw: width, sh: height }
  if (current > target) {
    const sw = Math.round(height * target)
    return { sx: Math.round((width - sw) / 2), sy: 0, sw, sh: height }
  }
  const sh = Math.round(width / target)
  return { sx: 0, sy: Math.round((height - sh) / 2), sw: width, sh }
}

/** "png" or "jpeg" by the file's first bytes, or null for anything else. */
export function imageKind(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  return null
}

/**
 * The ffmpeg filter that turns a source frame into a thumbnail candidate. With a region
 * (normalized 0 to 1, for example the game area left after removing the streamer's camera)
 * only that part of the frame is kept, in even pixels, before scaling down to `maxWidth`.
 */
export function thumbnailVideoFilter(maxWidth: number, region?: { x: number; y: number; width: number; height: number } | null): string {
  const scale = `scale='min(${Math.round(maxWidth)},iw)':-2`
  if (!region) return scale
  const n = (value: number): string => value.toFixed(5)
  const even = (axis: 'iw' | 'ih', fraction: number): string => `'trunc(${axis}*${n(fraction)}/2)*2'`
  return `crop=${even('iw', region.width)}:${even('ih', region.height)}:${even('iw', region.x)}:${even('ih', region.y)},${scale}`
}

/** True when OpenAI's own safety filter refused the picture (it says so in the error text). */
export function isSafetyRefusal(message: string): boolean {
  return /safety[_ ]violations|safety system/i.test(message)
}

/** The chosen frame first, then the others in order: the sequence to try when a frame is refused. */
export function frameOrder(selected: number, count: number): number[] {
  const all = Array.from({ length: Math.max(0, count) }, (_, i) => i)
  return all.includes(selected) ? [selected, ...all.filter((i) => i !== selected)] : all
}
