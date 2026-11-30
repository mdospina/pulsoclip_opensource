import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Pause, Play } from 'lucide-react'
import type { VoiceOption as Voice } from '@shared/voices'

/** A list of voices with a play button on each, so the person hears them before choosing. */
export default function VoicePicker({ value, onPick }: { value: string; onPick: (id: string) => void }): React.JSX.Element {
  const [voices, setVoices] = useState<Voice[] | null>(null)
  const [error, setError] = useState('')
  const [playing, setPlaying] = useState<string | null>(null)
  const [loadingPreview, setLoadingPreview] = useState<string | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    let alive = true
    void window.cutawan.listElevenVoices()
      .then((list) => { if (alive) setVoices(list) })
      .catch((err: unknown) => { if (alive) setError(clean(err)) })
    return () => { alive = false; audio.current?.pause() }
  }, [])

  const toggle = async (voice: Voice): Promise<void> => {
    if (playing === voice.id) { audio.current?.pause(); setPlaying(null); return }
    audio.current?.pause()
    setError('')
    setLoadingPreview(voice.id)
    try {
      const src = await window.cutawan.previewElevenVoice(voice.previewUrl)
      const player = new Audio(src)
      audio.current = player
      player.onended = () => setPlaying((now) => (now === voice.id ? null : now))
      await player.play()
      setPlaying(voice.id)
    } catch (err) {
      setError(clean(err))
      setPlaying(null)
    } finally {
      setLoadingPreview(null)
    }
  }

  if (error && !voices) return <p role="alert" className="text-xs text-red-400">{error}</p>
  if (!voices) return <p className="flex items-center gap-2 text-xs text-zinc-400"><Loader2 size={13} className="animate-spin" aria-hidden /> Cargando voces…</p>
  if (voices.length === 0) return <p className="text-xs text-zinc-400">No hay voces disponibles por ahora.</p>

  return (
    <div data-testid="voice-picker">
      {error && <p role="alert" className="mb-2 text-xs text-red-400">{error}</p>}
      <ul className="max-h-64 divide-y divide-surface-700 overflow-y-auto rounded-xl border border-surface-600 bg-surface-850">
        {voices.map((voice) => {
          const chosen = voice.id === value
          return (
            <li key={voice.id} className="flex items-center gap-3 px-3 py-2">
              <button type="button" onClick={() => void toggle(voice)} aria-label={`${playing === voice.id ? 'Detener' : 'Escuchar'} la voz ${voice.name}`}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-700 text-zinc-100 hover:bg-surface-600">
                {loadingPreview === voice.id ? <Loader2 size={14} className="animate-spin" /> : playing === voice.id ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm text-zinc-100">{voice.name}</div>
                <div className="truncate text-[11px] text-zinc-500">{voice.labels.join(' · ') || voice.description}</div>
              </div>
              <button type="button" onClick={() => onPick(voice.id)} disabled={chosen}
                className={`shrink-0 rounded-lg px-3 py-1.5 text-xs ${chosen ? 'bg-emerald-500/15 text-emerald-300' : 'border border-surface-600 text-zinc-200 hover:bg-surface-800'}`}>
                {chosen ? <span className="flex items-center gap-1"><Check size={12} /> En uso</span> : 'Usar esta voz'}
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const clean = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*':\s*(Error:\s*)?/, '')
