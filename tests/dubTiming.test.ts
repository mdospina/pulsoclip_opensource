import { describe, expect, it } from 'vitest'
import type { ClipDub, ClipTranslation, Transcript } from '@shared/types'
import { dubLineTempo, dubTimedLines, dubWordSpans, retimeTranscriptToDub } from '@shared/dubTiming'

const line = { start: 10, end: 14, source: 'hola', text: 'hola mundo' }
const translation: ClipTranslation = { version: 1, language: 'Spanish', lines: [line, { start: 14, end: 16, source: 'b', text: 'b' }], edited: false, accepted: true, createdAt: 0 }
const dub: ClipDub = {
  version: 1, provider: 'elevenlabs', model: 'm', voice: 'v', enabled: true, createdAt: 0,
  lines: [{ start: 10, end: 14, text: 'hola mundo', audioPath: 'a.mp3', audioSec: 2, tempo: 1, fit: 'natural' }]
}

describe('dubTiming', () => {
  it('ends a card where the dub voice stops', () => {
    expect(dubTimedLines(translation.lines, dub)[0].end).toBeCloseTo(12)
    expect(dubTimedLines(translation.lines, dub)[1].end).toBe(16)
  })

  it('squeezes the words of a dubbed sentence into the dub duration', () => {
    const transcript: Transcript = {
      language: 'es', durationSec: 20,
      segments: [{ id: 1, text: 'hola mundo', start: 10, end: 14, words: [{ text: 'hola', start: 10, end: 12 }, { text: 'mundo', start: 12, end: 14 }] }]
    }
    const out = retimeTranscriptToDub(transcript, dubWordSpans(translation, dub))
    expect(out.segments[0].words.map((w) => [w.start, w.end])).toEqual([[10, 11], [11, 12]])
  })

  it('shows the dub script as the words when the user edited it in the same language', () => {
    const edited: ClipTranslation = { ...translation, lines: [{ ...line, source: 'hola', text: 'buenas tardes amigos' }, translation.lines[1]] }
    const transcript: Transcript = {
      language: 'es', durationSec: 20,
      segments: [{ id: 1, text: 'hola', start: 10, end: 14, words: [{ text: 'hola', start: 10, end: 14 }] }]
    }
    const spans = dubWordSpans(edited, { ...dub, lines: [{ ...dub.lines[0], text: 'buenas tardes amigos' }] }, { scriptCaptions: true, transcriptLanguage: 'spanish' })
    const out = retimeTranscriptToDub(transcript, spans)
    expect(out.segments.flatMap((s) => s.words.map((w) => w.text))).toEqual(['buenas', 'tardes', 'amigos'])
    expect(out.segments[0].words[2].end).toBeCloseTo(12)
    // A different language keeps the original words.
    expect(dubWordSpans(edited, dub, { scriptCaptions: true, transcriptLanguage: 'en' })[0]?.text).toBeUndefined()
  })

  it('slows the voice with the speed control and fills the slot on request', () => {
    const voiced = { tempo: 1, audioSec: 2 }
    expect(dubLineTempo({}, voiced)).toBe(1)
    expect(dubLineTempo({ rate: 0.8 }, voiced)).toBeCloseTo(0.8)
    expect(dubLineTempo({ rate: 5 }, voiced)).toBeCloseTo(1.3)
    // A 4 s slot for 2 s of speech: slowed as far as allowed, not beyond.
    expect(dubLineTempo({ fillSlots: true }, voiced, 4)).toBeCloseTo(0.75)
    expect(dubLineTempo({ fillSlots: true }, voiced, 2.2)).toBeCloseTo(2 / 2.2)
    // Captions follow the slower voice.
    expect(dubTimedLines(translation.lines, { ...dub, rate: 0.8 })[0].end).toBeCloseTo(12.5)
  })

  it('does nothing without an enabled dub', () => {
    expect(dubWordSpans(translation, { ...dub, enabled: false })).toEqual([])
  })
})

