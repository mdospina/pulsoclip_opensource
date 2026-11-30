import type { PreviewFramePlan } from '@shared/previewFrame'
import { PREVIEW_ZOOM_ORIGIN_Y, previewObjectPosition, previewZoom, previewIsCrop, previewRegionStyle } from '@shared/previewFrame'
import { contentRegionPixels, detailPanelGeometry, validContentRegion } from '@shared/contentRegion'
import { compositionPixels } from '@shared/composition'

/** Apply crop focus and zoom directly to the preview DOM (bypasses React). */
export function applyPreviewVideoFrame(
  video: HTMLVideoElement,
  zoomLayer: HTMLDivElement,
  plan: PreviewFramePlan,
  t: number,
  overview?: HTMLCanvasElement | null
): void {
  const composition = plan.isCrop ? plan.fitRanges?.find(r => t >= r.start && t < r.end)?.composition : undefined
  if (validContentRegion(plan.gameRegion, true) && overview) {
    video.style.visibility = 'hidden'
    if (video.readyState < 2 || !video.videoWidth || !video.clientWidth) return
    const ctx = overview.getContext('2d')
    if (!ctx) return
    const r = contentRegionPixels(plan.gameRegion, video.videoWidth, video.videoHeight)
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    const w = Math.max(2, Math.round(video.clientWidth * ratio))
    const h = Math.max(2, Math.round(video.clientHeight * ratio))
    if (overview.width !== w) overview.width = w
    if (overview.height !== h) overview.height = h
    overview.style.height = `${video.clientHeight}px`
    overview.style.display = 'block'
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, w, h)
    const draw = (scale: number, focus: number): void => {
      const width = r.width * scale, height = r.height * scale
      ctx.drawImage(video, r.x, r.y, r.width, r.height, (w - width) * focus, (h - height) / 2, width, height)
    }
    const cover = Math.max(w / r.width, h / r.height)
    if (plan.gameMode === 'fit-blur') {
      ctx.save()
      ctx.filter = 'blur(12px) brightness(0.8)'
      draw(cover * 1.1, 0.5)
      ctx.restore()
    }
    const fill = plan.gameMode === 'crop'
    draw(fill ? cover : Math.min(w / r.width, h / r.height), fill ? previewObjectPosition(plan, t, r.width, r.height, w, h) : 0.5)
    overview.style.transformOrigin = `50% ${PREVIEW_ZOOM_ORIGIN_Y * 100}%`
    overview.style.transform = `scale(${previewZoom(plan, t)})`
    zoomLayer.style.transform = 'none'
    return
  }
  if (overview) overview.style.transform = 'none'
  video.style.visibility = 'visible'
  if (composition && overview && video.readyState >= 2 && video.videoWidth > 0 && video.clientWidth > 0) {
    const context = overview.getContext('2d')
    if (context) {
      // Use export geometry even on a small preview; only the final canvas is scaled.
      const pixels = compositionPixels(composition, { width: video.videoWidth, height: video.videoHeight }, 1080, 1920)
      if (pixels.length) {
        const ratio = Math.min(window.devicePixelRatio || 1, 2)
        const width = Math.max(2, Math.round(video.clientWidth * ratio))
        const height = Math.max(2, Math.round(video.clientHeight * ratio))
        if (overview.width !== width) overview.width = width
        if (overview.height !== height) overview.height = height
        overview.style.height = `${video.clientHeight}px`
        overview.style.display = 'block'
        context.setTransform(width / 1080, 0, 0, height / 1920, 0, 0)
        const background = plan.compositionBackground
        context.fillStyle = background?.mode === 'color' && /^#[0-9a-fA-F]{6}$/.test(background.color ?? '') ? background.color! : '#000'
        context.fillRect(0, 0, 1080, 1920)
        const picture = background?.mode === 'image' && background.image ? previewBackgroundImage(background.image) : null
        if (picture) {
          // Cover the whole frame, like the export's scale + crop.
          const scale = Math.max(1080 / picture.naturalWidth, 1920 / picture.naturalHeight)
          const drawW = picture.naturalWidth * scale
          const drawH = picture.naturalHeight * scale
          context.drawImage(picture, (1080 - drawW) / 2, (1920 - drawH) / 2, drawW, drawH)
        }
        if (background?.mode === 'blur') {
          // Same idea as the export: a dimmed, enlarged, blurred copy of the video.
          const sourceRatio = video.videoWidth / video.videoHeight
          const targetRatio = 1080 / 1920
          const cropW = sourceRatio > targetRatio ? video.videoHeight * targetRatio : video.videoWidth
          const cropH = sourceRatio > targetRatio ? video.videoHeight : video.videoWidth / targetRatio
          context.save()
          context.filter = 'blur(22px) brightness(0.8)'
          context.drawImage(video, (video.videoWidth - cropW) / 2, (video.videoHeight - cropH) / 2, cropW, cropH, -60, -60, 1200, 2040)
          context.restore()
        }
        for (const { source: s, target: d } of pixels) {
          context.drawImage(video, s.x, s.y, s.width, s.height, d.x, d.y, d.width, d.height)
        }
        video.style.visibility = 'hidden'
        zoomLayer.style.transform = 'none'
        return
      }
    }
  }
  const focusX = previewObjectPosition(plan, t, video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight)
  const zoom = previewZoom(plan, t)
  const isCrop = previewIsCrop(plan, t)
  video.style.objectFit = isCrop ? 'cover' : 'contain'
  video.style.objectPosition = isCrop ? `${focusX * 100}% 50%` : '50% 50%'
  const region = previewRegionStyle(plan, t, video.videoWidth, video.videoHeight, video.clientWidth, video.clientHeight)
  video.style.transform = region?.transform ?? 'none'
  video.style.clipPath = region?.clipPath ?? 'none'
  if (overview) {
    const shot = plan.isCrop ? plan.fitRanges?.find(r => t >= r.start && t < r.end && r.overview && r.region) : undefined
    overview.style.display = shot && region && video.readyState >= 2 ? 'block' : 'none'
    if (shot?.region && region && video.readyState >= 2) {
      const w = video.clientWidth, h = detailPanelGeometry(video.clientHeight).overviewHeight
      const ratio = window.devicePixelRatio || 1
      if (overview.width !== Math.round(w * ratio)) overview.width = Math.round(w * ratio)
      if (overview.height !== Math.round(h * ratio)) overview.height = Math.round(h * ratio)
      overview.style.height = `${h}px`
      const context = overview.getContext('2d')
      if (context) {
        context.setTransform(ratio, 0, 0, ratio, 0, 0)
        context.fillStyle = '#000'
        context.fillRect(0, 0, w, h)
        const scale = Math.min(w / video.videoWidth, h / video.videoHeight)
        const x = (w - video.videoWidth * scale) / 2, y = (h - video.videoHeight * scale) / 2
        context.drawImage(video, x, y, video.videoWidth * scale, video.videoHeight * scale)
        const p = contentRegionPixels(shot.region, video.videoWidth, video.videoHeight)
        const stroke = Math.max(2, Math.round(video.videoWidth / 320)) * scale
        context.strokeStyle = '#60a5fa'
        context.lineWidth = stroke
        context.strokeRect(x + p.x * scale + stroke / 2, y + p.y * scale + stroke / 2,
          p.width * scale - stroke, p.height * scale - stroke)
      }
    }
  }
  zoomLayer.style.transformOrigin = `50% ${PREVIEW_ZOOM_ORIGIN_Y * 100}%`
  zoomLayer.style.transform = zoom > 1.0001 ? `scale(${zoom}) translateZ(0)` : 'translateZ(0)'
}

const backgroundImages = new Map<string, HTMLImageElement>()

/** The picture for the preview, or null while it loads; asks for a redraw once ready. */
function previewBackgroundImage(path: string): HTMLImageElement | null {
  let image = backgroundImages.get(path)
  if (!image) {
    image = new Image()
    const loading = image
    loading.onload = () => window.dispatchEvent(new Event('cutawan:redraw-preview'))
    loading.src = window.cutawan.mediaUrl(path)
    backgroundImages.set(path, loading)
  }
  return image.complete && image.naturalWidth > 0 ? image : null
}
