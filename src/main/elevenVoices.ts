import type { VoiceOption } from '@shared/voices'
import { cloudRoute } from './license'
import { getElevenLabsKey } from './settings'


const TIMEOUT_MS = 15_000
const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/**
 * The voices the person can dub with. On PulsoClip credits the list comes from the service (its
 * own ElevenLabs voices, the only ones the service can speak with); with their own key it is
 * their ElevenLabs library, cloned voices included.
 */
export async function listVoices(): Promise<VoiceOption[]> {
  const cloud = cloudRoute()
  if (cloud) {
    const response = await fetch(`${cloud.base}/elevenlabs/voices`, {
      headers: { Authorization: `Bearer ${cloud.key}`, 'X-Pulso-Instance': cloud.instanceId },
      signal: AbortSignal.timeout(TIMEOUT_MS)
    }).catch(() => { throw new Error('No se pudo conectar con el servicio de PulsoClip. Revisa tu conexión.') })
    if (!response.ok) throw new Error('Las voces no están disponibles por ahora. Inténtalo de nuevo en unos minutos.')
    const data = (await response.json().catch(() => ({}))) as { voices?: VoiceOption[] }
    return Array.isArray(data.voices) ? data.voices : []
  }

  const key = getElevenLabsKey()
  if (!key) throw new Error('Configura tu clave de ElevenLabs en Ajustes, o usa los créditos de PulsoClip, para ver las voces.')
  const response = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': key },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  }).catch(() => { throw new Error('No se pudo conectar con ElevenLabs. Revisa tu conexión.') })
  if (response.status === 401) throw new Error('ElevenLabs rechazó tu clave. Revísala en Ajustes.')
  if (!response.ok) throw new Error(`ElevenLabs respondió con el error ${response.status}.`)
  const data = (await response.json().catch(() => ({}))) as { voices?: Record<string, unknown>[] }
  return (data.voices ?? [])
    .filter((v) => text(v.voice_id) && text(v.preview_url).startsWith('https://'))
    .map((v) => {
      const labels = (v.labels && typeof v.labels === 'object' ? v.labels : {}) as Record<string, unknown>
      return {
        id: text(v.voice_id), name: text(v.name).slice(0, 60), description: text(v.description).slice(0, 160),
        labels: ['gender', 'age', 'accent', 'use_case'].map((k) => text(labels[k])).filter(Boolean).slice(0, 4), previewUrl: text(v.preview_url)
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Hosts ElevenLabs serves its voice samples from. Anything else is refused, so the app cannot be pointed at other servers. */
export function isPreviewUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && (url.hostname === 'storage.googleapis.com' || url.hostname === 'elevenlabs.io' || url.hostname.endsWith('.elevenlabs.io'))
  } catch {
    return false
  }
}

/** Downloads a voice sample and returns it as a data URL, so the window can play it without opening remote media. */
export async function previewVoice(url: string): Promise<string> {
  if (!isPreviewUrl(url)) throw new Error('Esa muestra de voz no es válida.')
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => { throw new Error('No se pudo descargar la muestra.') })
  if (!response.ok) throw new Error('No se pudo descargar la muestra.')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length === 0 || bytes.length > 3_000_000) throw new Error('La muestra de voz no es válida.')
  return `data:audio/mpeg;base64,${bytes.toString('base64')}`
}
