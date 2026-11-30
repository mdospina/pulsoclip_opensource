import { describe, expect, it } from 'vitest'
import { subtitleTranscript, voiceoverCaptionTranscript } from '../src/shared/captionTranscript'
import type { Transcript } from '../src/shared/types'

const word = (text: string, start: number, end: number) => ({ text, start, end })
const transcript: Transcript = {
  language: 'es',
  durationSec: 10,
  segments: [
    { id: 1, text: 'hola gracias por el juego', start: 0, end: 2, words: [word('hola', 0, 0.5), word('gracias', 0.5, 1), word('por', 1, 1.5), word('el', 1.5, 1.8), word('juego', 1.8, 2)] },
    { id: 2, text: 'Get out of here now', start: 3, end: 5, words: [word('Get', 3, 3.5), word('out', 3.5, 4), word('of', 4, 4.3), word('here', 4.3, 4.7), word('now', 4.7, 5)] }
  ]
}

describe('subtitleTranscript', () => {
  it('returns the transcript untouched without options', () => {
    expect(subtitleTranscript(transcript, {})).toBe(transcript)
  })

  it('hides the streamer segments only', () => {
    const shown = subtitleTranscript(transcript, { hideStreamer: true })
    expect(shown.segments.map((s) => s.id)).toEqual([200])
  })

  it('retimes translated text inside the original segment span', () => {
    const shown = subtitleTranscript(transcript, { translation: { language: 'Portuguese', segments: [{ id: 200, text: 'Saia daqui agora' }] } })
    const seg = shown.segments[1]
    expect(seg.words.map((w) => w.text)).toEqual(['Saia', 'daqui', 'agora'])
    expect(seg.words[0].start).toBe(3)
    expect(seg.words[2].end).toBe(5)
    expect(shown.segments).toHaveLength(2)
  })

  it('separates Spanish and English sentences inside one segment', () => {
    const w = (t: string, i: number) => ({ text: t, start: i, end: i + 1 })
    const words = ['¿Y', 'a', 'cada', 'otro?', 'Look,', 'I', 'told', 'you', 'what', 'I', 'was', 'doing.'].map(w)
    const mixed: Transcript = { language: 'es', durationSec: 20, segments: [{ id: 1, text: words.map((x) => x.text).join(' '), start: 0, end: 12, words }] }
    const shown = subtitleTranscript(mixed, { hideStreamer: true })
    expect(shown.segments.map((s) => s.text)).toEqual(['Look, I told you what I was doing.'])
  })
})

describe('voiceoverCaptionTranscript', () => {
  const recording: Transcript = {
    language: 'es', durationSec: 4,
    segments: [{ id: 0, text: 'hola mundo', start: 0.5, end: 1.5, words: [word('hola', 0.5, 1), word('mundo', 1, 1.5)] }]
  }
  const base = { edit: { voiceoverPath: '/v/a.wav', voiceoverOffsetSec: 2, captionsFromVoiceover: true }, voiceoverCaptions: { path: '/v/a.wav', transcript: recording } } as never

  it('shifts the words by the recording offset', () => {
    const shown = voiceoverCaptionTranscript(base)!
    expect(shown.segments[0].words.map((w) => [w.start, w.end])).toEqual([[2.5, 3], [3, 3.5]])
  })

  it('is off unless enabled and the transcript belongs to the current recording', () => {
    expect(voiceoverCaptionTranscript({ ...(base as object), edit: { voiceoverPath: '/v/a.wav', captionsFromVoiceover: false } } as never)).toBeNull()
    expect(voiceoverCaptionTranscript({ ...(base as object), edit: { voiceoverPath: '/v/other.wav', captionsFromVoiceover: true } } as never)).toBeNull()
  })
})
