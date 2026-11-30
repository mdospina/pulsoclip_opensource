import type { Clip, Transcript, TranscriptSegment, TranscriptWord } from './types'
import { retimeTranscriptToDub, type DubWordSpan } from './dubTiming'

const SPANISH_TRANSCRIPT_WORDS = new Set([
  'aqui', 'ahora', 'algo', 'alguien', 'bien', 'bueno', 'cada', 'casi', 'como', 'con', 'cuando',
  'dame', 'digan', 'digas', 'dijo', 'dime', 'donde', 'ella', 'ellos', 'eres', 'esa', 'ese', 'eso',
  'esta', 'estaba', 'estan', 'estoy', 'fue', 'gente', 'gracias', 'hace', 'hago', 'hay', 'hermano',
  'hice', 'hola', 'jajaja', 'jaja', 'juego', 'luego', 'matamos', 'mataste', 'mato', 'mira', 'mierda',
  'mucho', 'nada', 'nos', 'otro', 'para', 'parce', 'pero', 'porque', 'puede', 'puedo', 'quiero',
  'sabes', 'ser', 'siempre', 'tengo', 'tiene', 'todo', 'vamos', 'verdad', 'vida', 'wey', 'yo'
])

const ENGLISH_TRANSCRIPT_WORDS = new Set([
  'about', 'and', 'are', 'because', 'but', 'can', 'come', 'do', 'for', 'get', 'got', 'he', 'her',
  'here', 'his', 'how', 'i', 'is', 'it', 'just', 'like', 'me', 'my', 'not', 'now', 'of', 'on',
  'or', 'she', 'that', 'the', 'their', 'them', 'there', 'they', 'this', 'to', 'we', 'what', 'when',
  'where', 'who', 'with', 'you', 'your'
])

/** Prefer confident Spanish transcript spans so English game dialogue is left alone. */
export function isLikelySpanishSpeech(text: string): boolean {
  if (/[¿¡]/u.test(text)) return true
  const normalized = text.toLocaleLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
  const words = normalized.match(/[a-z]+/gu) ?? []
  let spanish = 0
  let english = 0
  for (const word of words) {
    if (SPANISH_TRANSCRIPT_WORDS.has(word)) spanish += 1
    if (ENGLISH_TRANSCRIPT_WORDS.has(word)) english += 1
  }
  return spanish > english && spanish > 0
}

export function transcriptUsesSpanish(language: string): boolean {
  const normalized = language.trim().toLocaleLowerCase()
  return normalized === 'es' || normalized.startsWith('es-') || normalized.includes('spanish') || normalized.includes('español')
}


const SPANISH_SENTENCE_WORDS = new Set([
  'los', 'las', 'una', 'que', 'del', 'por', 'mi', 'tu', 'muy', 'pues', 'oye', 'vale', 'tio', 'dios',
  'mano', 'amigo', 'amigos', 'hombre', 'hermanos', 'mas', 'asi', 'esto', 'estas', 'este', 'estos',
  'ya', 'se', 'es', 'si', 'lo', 'te', 'al', 'el', 'la', 'un', 'son', 'soy', 'eres', 'tambien',
  'entonces', 'vaya', 'venga', 'ojala', 'cabron', 'carajo', 'joder', 'coño', 'chaval', 'tio', 'tia'
])

/** Spanish accents, ñ and ¿¡ essentially never appear in English dialogue. */
function isSpanishSentence(text: string): boolean {
  if (/[¿¡ñáéíóúü]/iu.test(text)) return true
  if (isLikelySpanishSpeech(text)) return true
  const normalized = text.toLocaleLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
  const words = normalized.match(/[a-z]+/gu) ?? []
  const spanish = words.filter((w) => SPANISH_SENTENCE_WORDS.has(w)).length
  const english = words.filter((w) => ENGLISH_TRANSCRIPT_WORDS.has(w)).length
  return spanish > english && spanish > 0
}

/**
 * Caption lines. A transcript segment often mixes the streamer's Spanish and
 * the game's English in one breath, so captions work on single sentences:
 * `id = segment.id * 100 + index`, stable for hiding and translation.
 */
export function captionUnits(transcript: Transcript): Transcript {
  const segments: TranscriptSegment[] = []
  for (const segment of transcript.segments) {
    if (segment.words.length === 0) {
      segments.push({ ...segment, id: segment.id * 100 })
      continue
    }
    const groups: TranscriptWord[][] = [[]]
    segment.words.forEach((w, i) => {
      const current = groups[groups.length - 1]
      // An opening ¿ or ¡ starts a new sentence even after a missing full stop.
      if (current.length > 0 && /^[¿¡]/.test(w.text) && groups.length < 99) groups.push([])
      groups[groups.length - 1].push(w)
      if (/[.?!…]["')\]]?$/.test(w.text) && i < segment.words.length - 1 && groups.length < 99) groups.push([])
    })
    groups.filter((g) => g.length > 0).forEach((words, i) => {
      segments.push({
        id: segment.id * 100 + i,
        text: words.map((w) => w.text).join(' '),
        start: words[0].start,
        end: words[words.length - 1].end,
        words,
        energy: segment.energy
      })
    })
  }
  return { ...transcript, segments }
}

/** Whether a caption line is the streamer talking (Spanish) in a Spanish transcript. */
export function isStreamerUnit(transcript: Pick<Transcript, 'language'>, unit: Pick<TranscriptSegment, 'text'>): boolean {
  return transcriptUsesSpanish(transcript.language) && isSpanishSentence(unit.text)
}

/** Spread translated text over the original line's timing, by word length. */
function retime(segment: TranscriptSegment, text: string): TranscriptSegment {
  const tokens = text.split(/\s+/).filter(Boolean)
  const first = segment.words[0]?.start ?? segment.start
  const last = segment.words[segment.words.length - 1]?.end ?? segment.end
  if (tokens.length === 0 || !(last > first)) return segment
  const weights = tokens.map((t) => t.length + 1)
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = first
  const words: TranscriptWord[] = tokens.map((token, i) => {
    const start = cursor
    cursor += ((last - first) * weights[i]) / total
    return { text: token, start, end: i === tokens.length - 1 ? last : cursor }
  })
  return { ...segment, text: tokens.join(' '), words }
}

export interface SubtitleOptions {
  hideStreamer?: boolean
  translation?: Clip['captionTranslation']
  /** English transcript of just the game's dialogue; replaces the project transcript. */
  gameTranscript?: Transcript | null
  /** Sentences voiced by an AI dub: their words follow the dub voice's pace. */
  dubSpans?: DubWordSpan[]
}

function overlapRatio(unit: TranscriptSegment, others: TranscriptSegment[]): number {
  const length = unit.end - unit.start
  if (!(length > 0)) return 0
  let covered = 0
  for (const other of others) covered += Math.max(0, Math.min(unit.end, other.end) - Math.max(unit.start, other.start))
  return covered / length
}

/**
 * The caption lines before translation: one per sentence, with the streamer's
 * speech removed when asked. When a game-dialogue transcript exists, lines that
 * sit on top of the streamer's Spanish (judged on the project transcript) or
 * read as Spanish are dropped.
 */
export function captionLines(transcript: Transcript, options: SubtitleOptions): Transcript {
  const game = options.gameTranscript ?? null
  const base = captionUnits(game ?? transcript)
  if (!options.hideStreamer) return base
  if (!game) return { ...base, segments: base.segments.filter((u) => !isStreamerUnit(base, u)) }
  const projectUnits = captionUnits(transcript)
  const streamer = projectUnits.segments.filter((u) => isStreamerUnit(projectUnits, u))
  return {
    ...base,
    segments: base.segments.filter((u) => !isSpanishSentence(u.text) && overlapRatio(u, streamer) < 0.6)
  }
}

/**
 * The transcript the on-screen captions are built from. Audio decisions
 * (voice reduction) keep using the raw transcript; this one can hide the
 * streamer's sentences, use the game-dialogue transcript and swap in the
 * clip's translation. Shared by the preview and the export.
 */
export function subtitleTranscript(transcript: Transcript, options: SubtitleOptions): Transcript {
  const spans = options.dubSpans ?? []
  if (!options.hideStreamer && !options.translation && !options.gameTranscript) return retimeTranscriptToDub(transcript, spans)
  const lines = captionLines(transcript, options)
  const translated = new Map((options.translation?.segments ?? []).map((s) => [s.id, s.text]))
  return retimeTranscriptToDub({
    ...lines,
    segments: lines.segments.map((unit) => {
      const text = translated.get(unit.id)
      return text ? retime(unit, text) : unit
    })
  }, spans)
}

/**
 * Captions built from the user's own recording, in OUTPUT time (0 = first
 * frame of the exported clip), so they follow the new audio. Null unless the
 * clip opted in and the transcript belongs to the current recording.
 */
export function voiceoverCaptionTranscript(clip: Pick<Clip, 'edit' | 'voiceoverCaptions'>): Transcript | null {
  const saved = clip.voiceoverCaptions
  if (!clip.edit.captionsFromVoiceover || !saved || !clip.edit.voiceoverPath || saved.path !== clip.edit.voiceoverPath) return null
  const offset = Math.max(0, clip.edit.voiceoverOffsetSec ?? 0)
  return {
    ...saved.transcript,
    segments: saved.transcript.segments.map((segment) => ({
      ...segment,
      start: segment.start + offset,
      end: segment.end + offset,
      words: segment.words.map((word) => ({ ...word, start: word.start + offset, end: word.end + offset }))
    }))
  }
}
