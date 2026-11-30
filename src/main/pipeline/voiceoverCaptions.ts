import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { Transcript } from '@shared/types'
import { runFfmpeg } from './ffmpeg'
import { transcribeChunks } from './transcribe'
import { getAnalysisCredential, getModelPreferences } from '../settings'

/**
 * Transcribes the user's own recording so the captions can follow it. Times
 * start at 0 at the beginning of the recording; the clip's start offset is
 * applied later, so moving the recording does not need a new transcription.
 * The language is detected from the audio: the recording is often not in the
 * language the original video was transcribed in.
 */
export async function transcribeVoiceover(recordingPath: string, signal?: AbortSignal): Promise<Transcript> {
  const dir = join(tmpdir(), 'cutawan', `voiceover-captions-${randomUUID()}`)
  await mkdir(dir, { recursive: true })
  try {
    const path = join(dir, 'audio.mp3')
    await runFfmpeg(['-i', recordingPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', path], { signal })
    const transcript = await transcribeChunks(
      getAnalysisCredential() ?? '',
      getModelPreferences().transcriptionModel,
      [{ path, offsetSec: 0, keepFromSec: 0, keepToSec: Infinity }],
      'auto',
      undefined,
      signal
    )
    if (transcript.segments.length === 0) throw new Error('No speech was found in your recording.')
    return transcript
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
