import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import type { Clip, Project, Transcript } from '@shared/types'
import { runFfmpeg } from './ffmpeg'
import { transcribeChunks } from './transcribe'
import { getAnalysisCredential, getModelPreferences } from '../settings'

/**
 * The project transcript is made in the streamer's language, so Whisper tends
 * to skip or garble the game's English dialogue. This transcribes just one
 * clip's audio in English; captions use it in place of the project transcript.
 */
export async function transcribeGameDialogue(project: Project, clip: Clip, signal?: AbortSignal): Promise<Transcript> {
  if (!project.video.hasAudio) throw new Error('This source has no audio track to transcribe.')
  const start = Math.max(0, clip.edit.start - 1)
  const end = Math.min(project.video.durationSec, clip.edit.end + 1)
  if (!(end > start)) throw new Error('The clip has an invalid time range.')
  const dir = join(tmpdir(), 'cutawan', `game-dialogue-${randomUUID()}`)
  await mkdir(dir, { recursive: true })
  try {
    const path = join(dir, 'audio.mp3')
    await runFfmpeg([
      '-ss', start.toFixed(3), '-t', (end - start).toFixed(3), '-i', project.video.path,
      '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', path
    ], { signal })
    return await transcribeChunks(
      getAnalysisCredential() ?? '',
      getModelPreferences().transcriptionModel,
      [{ path, offsetSec: start, keepFromSec: 0, keepToSec: Infinity }],
      'en',
      undefined,
      signal
    )
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
}
