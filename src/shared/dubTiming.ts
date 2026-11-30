import type { ClipDub, ClipTranslation, DubLine, Transcript, TranscriptSegment, TranscriptWord, TranslationLine } from './types'

/**
 * How long each dubbed line really speaks, so captions follow the dub voice
 * and not the original speaker's pace. Kept free of other shared modules so
 * both the dub plan and the caption code can use it without an import cycle.
 */

/** Most a line may be sped up after the faster re-request. */
export const DUB_MAX_TEMPO = 1.25
/** Silence kept before the next line's slot. */
export const DUB_LINE_GAP_SEC = 0.05

/** The dub line that voices a translation line as it reads now, if any. */
export function dubLineFor(dub: ClipDub | undefined, line: TranslationLine): DubLine | undefined {
  return dub?.lines.find((d) => Math.abs(d.start - line.start) < 0.01 && Math.abs(d.end - line.end) < 0.01 && d.text === line.text)
}

/** Range of the user's voice speed control. */
export const DUB_RATE_MIN = 0.7
export const DUB_RATE_MAX = 1.3
/** Slowest a line is stretched to when filling its slot. */
export const DUB_FILL_MIN_TEMPO = 0.75

/**
 * Playback tempo of one dub line: the fit tempo chosen when it was voiced
 * (never below 1), times the user's speed control. With "fill slots" the line
 * is instead stretched or squeezed to take the whole `availableSec`.
 */
export function dubLineTempo(dub: Pick<ClipDub, 'rate' | 'fillSlots'>, voiced: Pick<DubLine, 'tempo' | 'audioSec'>, availableSec?: number): number {
  if (dub.fillSlots && availableSec !== undefined && availableSec > 0.05) {
    return Math.min(DUB_MAX_TEMPO, Math.max(DUB_FILL_MIN_TEMPO, voiced.audioSec / availableSec))
  }
  const fit = Math.min(DUB_MAX_TEMPO, Math.max(1, voiced.tempo || 1))
  const rate = Math.min(DUB_RATE_MAX, Math.max(DUB_RATE_MIN, dub.rate ?? 1))
  return fit * rate
}

/** Seconds a line's dub speaks for, never running into the next line's slot. Null when it is not voiced. */
export function dubSpokenSec(dub: ClipDub | undefined, line: TranslationLine, nextStart?: number): number | null {
  if (!dub?.enabled) return null
  const voiced = dubLineFor(dub, line)
  if (!voiced) return null
  const available = nextStart !== undefined ? nextStart - line.start - DUB_LINE_GAP_SEC : undefined
  let sec = voiced.audioSec / dubLineTempo(dub, voiced, available)
  if (available !== undefined) sec = Math.min(sec, available)
  return sec > 0.05 ? sec : null
}

/** Translation lines with their end moved to where the dub voice stops speaking. */
export function dubTimedLines(lines: TranslationLine[], dub: ClipDub | undefined): TranslationLine[] {
  if (!dub?.enabled) return lines
  return lines.map((line, i) => {
    const sec = dubSpokenSec(dub, line, lines[i + 1]?.start)
    return sec === null ? line : { ...line, end: line.start + sec }
  })
}

export interface DubWordSpan {
  /** The sentence as the original speaker said it. */
  start: number
  end: number
  /** Where the dub voice finishes the same sentence. */
  newEnd: number
  /** The script the dub voice reads, when the captions should show it instead of the original words. */
  text?: string
}

/** Whether two language names or codes ("es", "Spanish", "es-MX") are the same language. */
export function sameLanguage(a: string | undefined, b: string | undefined): boolean {
  const norm = (value: string | undefined): string => {
    const raw = (value ?? '').trim().toLowerCase()
    const code = raw.split(/[-_]/)[0]
    if (/^[a-z]{2,3}$/.test(code)) {
      try { return (new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code).toLowerCase() } catch { return code }
    }
    return raw
  }
  const left = norm(a)
  return left !== '' && left === norm(b)
}

export interface DubSpanOptions {
  /**
   * Show the translation's text as the highlighted words, in the caption style,
   * instead of the original words.
   */
  scriptCaptions?: boolean
  /** Replace the words whatever the language. Otherwise only when it matches the transcript's. */
  anyLanguage?: boolean
  transcriptLanguage?: string
}

/**
 * Sentences whose caption words move to the dub voice's timing and/or are
 * replaced by the translation's text. Empty when neither applies.
 */
export function dubWordSpans(translation: ClipTranslation | undefined, dub: ClipDub | undefined, options: DubSpanOptions = {}): DubWordSpan[] {
  if (!translation?.accepted) return []
  const useScript = Boolean(options.scriptCaptions) &&
    (Boolean(options.anyLanguage) || sameLanguage(translation.languageCode ?? translation.language, options.transcriptLanguage))
  const lines = [...translation.lines].sort((a, b) => a.start - b.start)
  const spans: DubWordSpan[] = []
  lines.forEach((line, i) => {
    if (!(line.end > line.start)) return
    const sec = dubSpokenSec(dub, line, lines[i + 1]?.start)
    const text = useScript && line.text.trim() !== line.source.trim() ? line.text.trim() : undefined
    if (sec === null && !text) return
    spans.push({ start: line.start, end: line.end, newEnd: sec === null ? line.end : line.start + sec, ...(text ? { text } : {}) })
  })
  return spans
}

const EDGE_SEC = 0.02
/** Ids for caption segments built from a dub script; far above real segment ids. */
const SCRIPT_SEGMENT_ID = 9_000_000

/** The script's words spread over the dub line by length, as the translated-caption retime does. */
function scriptSegment(span: DubWordSpan, index: number): TranscriptSegment {
  const tokens = (span.text ?? '').split(/\s+/).filter(Boolean)
  const weights = tokens.map((t) => t.length + 1)
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = span.start
  const words: TranscriptWord[] = tokens.map((token, i) => {
    const start = cursor
    cursor += ((span.newEnd - span.start) * weights[i]) / total
    return { text: token, start, end: i === tokens.length - 1 ? span.newEnd : cursor }
  })
  return { id: SCRIPT_SEGMENT_ID + index, text: tokens.join(' '), start: span.start, end: span.newEnd, words }
}

/**
 * Make the captions follow the dub voice. Each dubbed sentence's words are
 * stretched or squeezed to last as long as the dub line, keeping the
 * speaker's rhythm; where the dub reads an edited script, those words are
 * replaced by the script's. Words outside any dubbed sentence are untouched.
 */
export function retimeTranscriptToDub(transcript: Transcript, spans: DubWordSpan[]): Transcript {
  if (!spans.length) return transcript
  const spanAt = (t: number): DubWordSpan | undefined => spans.find((s) => t >= s.start - EDGE_SEC && t <= s.end + EDGE_SEC)
  const move = (t: number): number => {
    const span = spanAt(t)
    if (!span) return t
    const clamped = Math.min(span.end, Math.max(span.start, t))
    return span.start + (clamped - span.start) * ((span.newEnd - span.start) / (span.end - span.start))
  }
  const replaced = (word: TranscriptWord): boolean => Boolean(spanAt((word.start + word.end) / 2)?.text)
  const segments: TranscriptSegment[] = []
  for (const segment of transcript.segments) {
    const kept = segment.words.filter((word) => !replaced(word))
    if (segment.words.length > 0 && kept.length === 0) continue
    const words = kept.map((word) => ({ ...word, start: move(word.start), end: move(word.end) }))
    segments.push(kept.length === segment.words.length
      ? { ...segment, start: move(segment.start), end: move(segment.end), words }
      : { ...segment, text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words })
  }
  spans.forEach((span, i) => { if (span.text) segments.push(scriptSegment(span, i)) })
  return { ...transcript, segments: segments.sort((a, b) => a.start - b.start) }
}
