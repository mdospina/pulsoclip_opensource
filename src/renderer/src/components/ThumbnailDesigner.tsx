import { useEffect, useRef, useState } from 'react'
import { Download, ImageIcon, Loader2, RefreshCw, Settings2, Sparkles } from 'lucide-react'
import type { ThumbnailDraft } from '@shared/types'
import { coverCrop, frameOrder, isSafetyRefusal } from '@shared/thumbnailFormat'
import { useStore } from '../store'
import { CREDITS_CHANGED } from './CreditsChip'

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('No se pudo cargar la imagen.'))
    image.src = url
  })
}

/**
 * The model may answer in another shape (older ones only draw 3:2): crop the middle
 * to the exact 16:9 or 9:16, so what is shown is what gets published.
 */
async function toExactShape(dataUrl: string, aspect: Aspect): Promise<string> {
  const image = await loadImage(dataUrl)
  const crop = coverCrop(image.naturalWidth, image.naturalHeight, aspect)
  if (crop.sw === image.naturalWidth && crop.sh === image.naturalHeight) return dataUrl
  const surface = document.createElement('canvas')
  surface.width = crop.sw
  surface.height = crop.sh
  surface.getContext('2d')!.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh)
  return surface.toDataURL('image/png')
}

/** JPEG keeps a picture well under YouTube's 2 MB thumbnail limit; PNG of a busy scene often does not. */
async function toJpegBytes(dataUrl: string): Promise<Uint8Array> {
  const image = await loadImage(dataUrl)
  const surface = document.createElement('canvas')
  surface.width = image.naturalWidth
  surface.height = image.naturalHeight
  const ctx = surface.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, surface.width, surface.height)
  ctx.drawImage(image, 0, 0)
  const blob = await new Promise<Blob>((resolve, reject) => surface.toBlob((b) => (b ? resolve(b) : reject(new Error('Error al crear el JPG.'))), 'image/jpeg', 0.92))
  return new Uint8Array(await blob.arrayBuffer())
}

type Phase = 'idle' | 'choosing' | 'drawing'
type Aspect = 'landscape' | 'portrait'

const ASPECTS: { value: Aspect; label: string }[] = [
  { value: 'landscape', label: 'YouTube 16:9' },
  { value: 'portrait', label: 'Shorts 9:16' }
]

const STEPS: Record<Exclude<Phase, 'idle'>, string> = {
  choosing: 'Eligiendo el mejor fotograma y escribiendo el titular…',
  drawing: 'Dibujando tu miniatura… puede tardar hasta un minuto'
}

/** Electron prefixes errors with "Error invoking remote method '...': Error: "; the person only needs the rest. */
const cleanError = (message: string): string => {
  const text = message.replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '')
  // OpenAI's own safety filter refuses some pictures (for example gore in a game). Say what happened and what to try.
  if (isSafetyRefusal(text)) {
    return 'OpenAI no aceptó esta imagen por su filtro de seguridad (suele pasar con escenas violentas, aunque sean de un videojuego). No se te cobró, y se probaron los otros fotogramas. Prueba con otro en "Ajustar titular, fotograma y estilo", o guarda la versión simple, sin IA.'
  }
  // Our own content check (see the acceptable use policy) refused the text.
  if (/acceptable use policy|prompt_rejected/i.test(text)) {
    return 'El texto de la miniatura no pasó la revisión de contenido, así que no se creó la imagen ni se te cobró. Cambia el titular o las notas e inténtalo de nuevo.'
  }
  return text
}

/** The part of an error the person can act on: a missing or rejected key. */
const needsKey = (message: string): boolean => /clave|key|api|verific|organiz/i.test(message)

export default function ThumbnailDesigner({ projectId, clipId }: { projectId: string; clipId: string }): React.JSX.Element {
  const setSettingsOpen = useStore((s) => s.setSettingsOpen)
  const [draft, setDraft] = useState<ThumbnailDraft | null>(null)
  // One AI picture per format: the YouTube and the Shorts cover are different images, and the one shown (and saved) must match the selected format.
  const [aiByAspect, setAiByAspect] = useState<Partial<Record<Aspect, string>>>({})
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [aspect, setAspect] = useState<Aspect>('landscape')
  const ai = aiByAspect[aspect] ?? null
  const [notes, setNotes] = useState('')
  const [useLogo, setUseLogo] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [adjust, setAdjust] = useState(false)
  const [credits, setCredits] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  // The plain version (no AI): the frame with text drawn on a canvas.
  const [simple, setSimple] = useState(false)
  const [top, setTop] = useState(false)
  const [logoRight, setLogoRight] = useState(true)
  const [painted, setPainted] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const busy = phase !== 'idle'
  const [W, H] = aspect === 'portrait' ? [1080, 1920] : [1280, 720]

  useEffect(() => {
    void window.cutawan.getLicense().then((l) => setCredits(l.useCredits ? 14 : null)).catch(() => undefined)
  }, [])

  useEffect(() => {
    if (!draft || !simple) return
    let active = true
    const paint = async (): Promise<void> => {
      const [frame, logo] = await Promise.all([loadImage(draft.frames[draft.selected]), draft.logo && useLogo ? loadImage(draft.logo) : null])
      const ctx = canvas.current?.getContext('2d')
      if (!active || !ctx) return
      const k = W / 1280
      const scale = Math.max(W / frame.width, H / frame.height)
      const w = frame.width * scale, h = frame.height * scale
      ctx.drawImage(frame, (W - w) / 2, (H - h) / 2, w, h)
      if (logo) {
        const factor = Math.min((180 * k) / logo.width, (120 * k) / logo.height)
        const lw = logo.width * factor, lh = logo.height * factor
        ctx.drawImage(logo, logoRight ? W - 30 * k - lw : 30 * k, top ? H - 30 * k - lh : 30 * k, lw, lh)
      }
      ctx.font = `bold ${Math.round(76 * k)}px Arial`
      ctx.fillStyle = 'white'
      ctx.strokeStyle = 'black'
      ctx.lineWidth = 10 * k
      ctx.lineJoin = 'round'
      const baseline = top ? 108 * k : H - 52 * k
      ctx.strokeText(draft.headline, 38 * k, baseline, W - 80 * k)
      ctx.fillText(draft.headline, 38 * k, baseline, W - 80 * k)
      setPainted(true)
    }
    void paint().catch((err) => { if (active) setError(String(err)) })
    return () => { active = false }
  }, [draft, simple, top, logoRight, useLogo, W, H])

  /** Prepares the frame and headline when there is none yet, then draws the cover with AI. */
  const create = async (): Promise<void> => {
    setError('')
    setNotice('')
    const target = aspect
    const keep = (image: string | null): void => setAiByAspect((all) => {
      const next = { ...all }
      if (image) next[target] = image
      else delete next[target]
      return next
    })
    let current = draft
    try {
      if (!current) {
        setPhase('choosing')
        current = await window.cutawan.designThumbnail(projectId, clipId)
        setDraft(current)
      }
    } catch (err) {
      setError(cleanError(err instanceof Error ? err.message : String(err)))
      setPhase('idle')
      return
    }
    try {
      setPhase('drawing')
      // OpenAI's safety filter may refuse one frame (gore in a game, for example) and accept another.
      // A refused request is refunded, so the other frames are tried in turn and only a picture that is made is paid.
      const order = frameOrder(current.selected, current.frames.length)
      let made: { image: string; index: number } | null = null
      let refusal: unknown = null
      for (const [attempt, index] of order.entries()) {
        if (attempt > 0) setNotice(`OpenAI no aceptó ese fotograma. Probando con otro (${attempt + 1} de ${order.length})…`)
        try {
          const image = await window.cutawan.generateThumbnail(projectId, clipId, {
            frame: current.frames[index], headline: current.headline, notes, aspect: target, quality: 'medium',
            includeLogo: useLogo && Boolean(current.logo)
          })
          made = { image, index }
          break
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          if (!isSafetyRefusal(message)) throw err
          refusal = err
        }
      }
      if (!made) throw refusal
      keep(await toExactShape(made.image, target))
      if (made.index !== current.selected) {
        setDraft({ ...current, selected: made.index })
        setNotice('Se usó otro fotograma porque OpenAI no aceptó el primero.')
      } else setNotice('')
      window.dispatchEvent(new Event(CREDITS_CHANGED))
      setSimple(false)
      setDirty(false)
    } catch (err) {
      // The frame and headline are ready, so the plain version still works.
      setNotice('')
      setError(cleanError(err instanceof Error ? err.message : String(err)))
      keep(null)
      setPainted(false)
      setSimple(true)
    } finally {
      setPhase('idle')
    }
  }

  const save = async (): Promise<void> => {
    if (!ai && !(simple && painted)) return
    setSaving(true)
    setNotice('')
    try {
      let bytes: Uint8Array
      if (ai && !simple) {
        bytes = await toJpegBytes(ai)
      } else {
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.current!.toBlob((b) => (b ? resolve(b) : reject(new Error('Error al crear el PNG.'))), 'image/png'))
        bytes = new Uint8Array(await blob.arrayBuffer())
      }
      const path = await window.cutawan.saveThumbnail(bytes)
      if (path) setNotice('Guardada en ' + path)
    } catch (err) {
      setError(cleanError(err instanceof Error ? err.message : String(err)))
    } finally {
      setSaving(false)
    }
  }

  const edit = (next: ThumbnailDraft): void => { setDraft(next); setDirty(true); setPainted(false) }
  const hasResult = Boolean(ai) || (simple && Boolean(draft))
  const canSave = !busy && !saving && (ai ? !simple : simple && painted)

  return (
    <section className="py-1 text-xs" data-testid="thumbnail-designer">
      <header className="mb-3 flex items-center gap-2">
        <ImageIcon size={15} className="text-accent-400" aria-hidden />
        <h3 className="font-display text-[13px]">Miniatura</h3>
        <div role="group" aria-label="Formato de la miniatura" className="ml-auto inline-flex rounded-lg border border-surface-600 bg-surface-850 p-0.5">
          {ASPECTS.map((a) => (
            <button key={a.value} type="button" aria-pressed={aspect === a.value} disabled={busy}
              onClick={() => { setAspect(a.value); setDirty(hasResult) }}
              className={`rounded-md px-2.5 py-1 transition ${aspect === a.value ? 'bg-surface-600 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'}`}>
              {a.label}
            </button>
          ))}
        </div>
      </header>

      {/* The picture: result, progress or an invitation. It is always shown whole, never cropped. */}
      <div className="relative mx-auto w-full">
        {ai && !simple && (
          <img src={ai} alt="Miniatura generada con IA" data-testid="thumbnail-result"
            className="mx-auto block max-h-[30rem] w-auto max-w-full rounded-xl border border-surface-600 bg-surface-850" />
        )}
        <canvas width={W} height={H} ref={canvas}
          className={simple && draft ? 'mx-auto block max-h-[30rem] w-auto max-w-full rounded-xl border border-surface-600' : 'hidden'} />
        {!hasResult && (
          <div className={`mx-auto flex flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-surface-600 bg-surface-850 px-6 text-center text-zinc-500 ${
            aspect === 'portrait' ? 'aspect-[9/16] h-[24rem]' : 'aspect-video w-full'}`}>
            {busy ? (
              <div role="status" className="flex flex-col items-center gap-3">
                <Loader2 size={24} className="animate-spin text-accent-400" aria-hidden />
                <p className="text-sm text-zinc-200">{STEPS[phase as Exclude<Phase, 'idle'>]}</p>
              </div>
            ) : (
              <>
                <Sparkles size={22} className="text-accent-400" aria-hidden />
                <p className="text-sm text-zinc-300">Una portada lista para publicar</p>
                <p>PulsoClip elige el mejor fotograma de este clip, escribe el titular y dibuja la miniatura.</p>
              </>
            )}
          </div>
        )}
        {hasResult && busy && (
          <div role="status" className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-xl bg-surface-950/80 px-6 text-center backdrop-blur-sm">
            <Loader2 size={24} className="animate-spin text-accent-400" aria-hidden />
            <p className="text-sm text-zinc-200">{STEPS[phase as Exclude<Phase, 'idle'>]}</p>
          </div>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy} onClick={() => void create()} data-testid="thumbnail-create"
          className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-zinc-100 px-4 py-3 text-sm font-semibold text-zinc-900 disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : hasResult ? <RefreshCw size={15} /> : <Sparkles size={15} />}
          {busy ? 'Creando…' : hasResult ? (dirty ? 'Generar con los cambios' : 'Otra versión') : 'Crear miniatura con IA'}
          {!busy && credits !== null && <span className="rounded-full bg-black/15 px-2 py-0.5 text-[11px] font-medium">{credits} créditos de miniaturas</span>}
        </button>
        {hasResult && (
          <button type="button" disabled={!canSave} onClick={() => void save()} data-testid="thumbnail-save"
            className="flex items-center gap-2 rounded-xl border border-surface-600 px-4 py-3 text-sm font-medium text-zinc-100 hover:bg-surface-800 disabled:opacity-50">
            {saving ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            {ai && !simple ? 'Guardar JPG' : 'Guardar PNG'}
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-red-300">
          <p className="break-words">{error}</p>
          {needsKey(error) && (
            <button type="button" onClick={() => setSettingsOpen(true)} className="mt-1.5 underline hover:text-red-200">
              Abrir Ajustes para revisar la clave
            </button>
          )}
          {/image credits/i.test(error) && (
            <button type="button" className="mt-1.5 underline hover:text-red-200"
              onClick={() => void window.cutawan.buyImageCredits().catch((err) => setError(cleanError(err instanceof Error ? err.message : String(err))))}>
              Comprar créditos de imágenes
            </button>
          )}
          {simple && draft && <p className="mt-1.5 text-zinc-400">Mientras tanto puedes guardar la versión simple, sin IA.</p>}
        </div>
      )}
      {notice && <p role="status" className="mt-3 break-words text-zinc-400">{notice}</p>}

      {draft && (
        <div className="mt-3 rounded-xl border border-surface-700">
          <button type="button" aria-expanded={adjust} onClick={() => setAdjust((v) => !v)}
            className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-zinc-300 hover:text-zinc-100">
            <Settings2 size={13} aria-hidden /> Ajustar titular, fotograma y estilo
            <span className="ml-auto text-zinc-500" aria-hidden>{adjust ? '−' : '+'}</span>
          </button>
          {adjust && (
            <div className="space-y-3 border-t border-surface-700 px-3 py-3">
              <label className="block text-zinc-400">Titular
                <input className="input mt-1 w-full" maxLength={100} value={draft.headline} aria-label="Titular"
                  onChange={(e) => edit({ ...draft, headline: e.target.value })} />
              </label>
              <div>
                <p className="mb-1 text-zinc-400">Fotograma base</p>
                <div className="flex gap-1.5">
                  {draft.frames.map((src, i) => (
                    <button key={i} type="button" aria-label={'Fotograma ' + (i + 1)} aria-pressed={i === draft.selected}
                      onClick={() => edit({ ...draft, selected: i })}
                      className={'w-1/3 overflow-hidden rounded-lg border-2 transition ' + (i === draft.selected ? 'border-accent-500' : 'border-transparent opacity-70 hover:opacity-100')}>
                      <img src={src} alt="" />
                    </button>
                  ))}
                </div>
              </div>
              <label className="block text-zinc-400">Indicaciones para la IA <span className="text-zinc-600">(opcional)</span>
                <textarea aria-label="Indicaciones extra" className="input mt-1 w-full resize-none" rows={2} maxLength={400}
                  placeholder="Colores, qué resaltar, estilo…" value={notes}
                  onChange={(e) => { setNotes(e.target.value); setDirty(true) }} />
              </label>
              {draft.logo && (
                <label className="flex items-center gap-2 text-zinc-300">
                  <input type="checkbox" checked={useLogo} onChange={(e) => { setUseLogo(e.target.checked); setDirty(true) }} />
                  Poner el logo de mi marca
                </label>
              )}
              <div className="flex flex-wrap items-center gap-2 border-t border-surface-700 pt-3">
                <button type="button" onClick={() => { setSimple(true); setPainted(false) }}
                  className={`rounded-lg border px-3 py-1.5 ${simple ? 'border-accent-500/70 text-zinc-100' : 'border-surface-600 text-zinc-300 hover:bg-surface-800'}`}>
                  Usar versión simple (sin IA)
                </button>
                {simple && (
                  <>
                    <button type="button" className="text-zinc-400 underline" onClick={() => { setTop(!top); setPainted(false) }}>Texto: {top ? 'arriba' : 'abajo'}</button>
                    {draft.logo && useLogo && <button type="button" className="text-zinc-400 underline" onClick={() => { setLogoRight(!logoRight); setPainted(false) }}>Logo: {logoRight ? 'derecha' : 'izquierda'}</button>}
                    {ai && <button type="button" className="text-zinc-400 underline" onClick={() => setSimple(false)}>Volver a la de IA</button>}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
