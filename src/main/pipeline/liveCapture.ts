import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Project, StreamChatOptions, VideoInfo } from '@shared/types'
import { chatPlatform, type ChatActivity } from '@shared/chatActivity'
import { collectStreamChat } from './streamChat'
import { collectTwitchChat } from './twitchChat'
import { projectDir, saveProject } from '../projects'
import { getImportPreferences } from '../settings'
import { probeVideo, FFMPEG_PATH } from './ffmpeg'
import {
  assertCookieAuthSupported,
  ensureYtDlp,
  fetchLiveStreamUrl,
  isAuthError,
  isCookieCopyError,
  isDpapiDecryptError,
  withSelfUpdateRetry,
  YtDlpError,
  type CookieAuthOptions
} from './ytdlp'
import type { ImportProgress } from '@shared/types'

interface CaptureSession {
  child: ChildProcess
  id: string
  path: string
  title: string
  exit: Promise<{ code: number | null; stderr: string }>
  mediaDurationSec: number
  mediaUpdatedAt?: number
  chat?: ReturnType<typeof collectStreamChat>
  unavailableChat?: ChatActivity
}

let capture: CaptureSession | null = null
const MIN_LIVE_CAPTURE_SEC = 5
const LIVE_CAPTURE_START_TIMEOUT_MS = 45_000

function loginHint(error: unknown, cookies: CookieAuthOptions): Error {
  if (!(error instanceof YtDlpError)) return error instanceof Error ? error : new Error(String(error))
  if (isDpapiDecryptError(error.message)) {
    return new Error('Windows could not read the saved browser login. Import a cookies.txt file in Settings, then retry.')
  }
  if (isCookieCopyError(error.message)) {
    return new Error('PulsoClip could not read the browser cookies. Close the browser or import a cookies.txt file in Settings, then retry.')
  }
  if (isAuthError(error.message) && (cookies.cookiesFromBrowser || cookies.cookiesFile)) {
    return new Error('The stream did not accept the saved login. Sign in to the stream in your browser, refresh the cookies file in Settings, then retry.')
  }
  return error
}

function captureFailureMessage(stderr: string, exitCode: number | null): string {
  const message = stderr.toLowerCase()
  let summary: string
  if (/403|401|forbidden|unauthorized/.test(message)) {
    summary = 'The platform refused the stream request. Check that the channel is public and available, or configure browser login in Settings.'
  } else if (/timed out|connection reset|network is unreachable|could not resolve|i\/o error/.test(message)) {
    summary = 'The connection to the live stream was interrupted. Check your internet connection and try again.'
  } else if (/invalid data|does not contain any stream|could not find codec parameters/.test(message)) {
    summary = 'The platform returned a stream format that PulsoClip could not record. Try again or use the stream’s VOD after it ends.'
  } else {
    summary = 'The recorder could not read a playable stream. Check that the live is still on and accessible, then try again.'
  }

  // The previous generic message discarded the only evidence explaining why
  // one particular Twitch channel failed. Keep a short, sanitized FFmpeg tail
  // so the user can distinguish auth, network, and manifest/codec failures.
  const detail = stderr
    .replace(/https?:\/\/[^\s"'<>]+/gi, (raw) => {
      try {
        const url = new URL(raw)
        return `${url.protocol}//${url.host}${url.pathname}`
      } catch {
        return '[stream URL]'
      }
    })
    .replace(/\b(authorization|cookie|set-cookie)\s*:[^\r\n]*/gi, '$1: [redacted]')
    .replace(/\bbearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
    .replace(/\b(token|signature|sig|auth|key)=([^&\s]+)/gi, '$1=[redacted]')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-4)
    .join(' | ')
    .slice(-700)
  return detail
    ? `${summary} FFmpeg exited (${exitCode ?? 'unknown'}): ${detail}`
    : `${summary} FFmpeg exited (${exitCode ?? 'unknown'}) without diagnostic output.`
}

function waitForLiveMedia(session: CaptureSession): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    let buffer = ''
    const timeout = setTimeout(() => finish(new Error(
      'PulsoClip could not receive video from this stream within 45 seconds. Check that the live is still running, then try again.'
    )), LIVE_CAPTURE_START_TIMEOUT_MS)

    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error) reject(error)
      else resolve()
    }

    session.child.stdout?.on('data', (data: Buffer) => {
      buffer += data.toString()
      const lines = buffer.split(/\r?\n/)
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const match = line.match(/^out_time_ms=(\d+)$/)
        const seconds = match ? Number(match[1]) / 1_000_000 : 0
        if (seconds > session.mediaDurationSec) {
          session.mediaDurationSec = seconds
          session.mediaUpdatedAt = Date.now()
        }
      }
      if (session.mediaDurationSec >= MIN_LIVE_CAPTURE_SEC) finish()
    })
    void session.exit.then((result) => {
      if (session.mediaDurationSec < MIN_LIVE_CAPTURE_SEC) {
        finish(new Error(captureFailureMessage(result.stderr, result.code)))
      }
    })
  })
}

export async function startLiveCapture(
  url: string,
  onProgress: (progress: ImportProgress) => void,
  chatOptions?: StreamChatOptions,
  onChatStatus: (message: string) => void = () => {}
): Promise<void> {
  if (capture) throw new Error('A live stream is already being captured.')
  const platform = chatPlatform(url)
  const publicChat = chatOptions && 'source' in chatOptions
  if (publicChat && (platform !== 'Twitch' || chatOptions.source !== 'twitch-public'))
    throw new Error('Direct public chat requires a Twitch channel URL.')
  if (chatOptions && !publicChat && (!platform || !Number.isInteger(chatOptions.port) || chatOptions.port < 1 || chatOptions.port > 65535))
    throw new Error('Choose a Twitch, Kick or YouTube live URL and a valid Streamer.bot port.')
  const prefs = getImportPreferences()
  const cookies: CookieAuthOptions = {
    cookiesFromBrowser: prefs.importCookiesBrowser || undefined,
    cookiesFile: prefs.importCookiesPath
  }
  assertCookieAuthSupported(cookies)

  const bin = await ensureYtDlp(onProgress)
  let stream: Awaited<ReturnType<typeof fetchLiveStreamUrl>>
  try {
    stream = await withSelfUpdateRetry(bin, onProgress, () => fetchLiveStreamUrl(bin, url, cookies))
  } catch (error) {
    throw loginHint(error, cookies)
  }

  const id = randomUUID()
  const dir = projectDir(id)
  const path = join(dir, 'source.mp4')
  await mkdir(dir, { recursive: true })
  const httpHeaders = Object.entries(stream.httpHeaders)
    .filter(([name]) => /^[a-z0-9-]+$/i.test(name) && !['host', 'content-length'].includes(name.toLowerCase()))
    .map(([name, value]) => `${name}: ${value.replace(/[\r\n]/g, '')}\r\n`)
    .join('')
  const child = spawn(FFMPEG_PATH, [
    '-hide_banner',
    '-loglevel', 'warning',
    '-nostats',
    '-stdin',
    '-progress', 'pipe:1',
    ...(httpHeaders ? ['-headers', httpHeaders] : []),
    '-i', stream.mediaUrl,
    '-map', '0:v:0',
    '-map', '0:a:0?',
    '-c', 'copy',
    // Some Twitch HLS streams expose AAC with ADTS headers. The MP4 muxer
    // cannot write those packets as-is; this bitstream filter fixes only AAC
    // streams and keeps audio/video copy (no quality loss or re-encode).
    ...(stream.audioCodec && /^(aac|mp4a)/i.test(stream.audioCodec) ? ['-bsf:a', 'aac_adtstoasc'] : []),
    '-movflags', '+frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4',
    '-y', path
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  child.stdin?.on('error', () => undefined)

  let stderr = ''
  const exit = new Promise<{ code: number | null; stderr: string }>((resolve) => {
    child.on('error', (error) => resolve({ code: null, stderr: error.message }))
    child.stderr?.on('data', (data: Buffer) => {
      stderr = `${stderr}${data.toString()}`.slice(-8192)
    })
    child.on('close', (code) => resolve({ code, stderr }))
  })
  const session: CaptureSession = {
    child,
    id,
    path,
    title: stream.title,
    exit,
    mediaDurationSec: 0
  }
  capture = session

  try {
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve)
      child.once('error', reject)
    })
    await waitForLiveMedia(session)
    if (chatOptions && platform) {
      const streamId = platform === 'YouTube' ? stream.broadcastId : new URL(url).pathname.split('/').filter(Boolean)[0]
      if (streamId) {
        try {
          const mediaTime = (): number => Date.now() - (session.mediaUpdatedAt ?? 0) < 3000 ? session.mediaDurationSec : 0
          session.chat = publicChat ? collectTwitchChat(streamId, mediaTime, onChatStatus)
            : collectStreamChat(platform, streamId, chatOptions, mediaTime, onChatStatus)
          void session.exit.then(() => session.chat?.close())
        } catch {
          session.unavailableChat = { source: platform, messages: 0, peaks: [], warning: 'Could not start the local chat connection.' }
        }
      } else session.unavailableChat = { source: platform, messages: 0, peaks: [], warning: 'Could not identify this broadcast for chat.' }
      if (session.unavailableChat) onChatStatus(session.unavailableChat.warning + ' Video capture continues.')
    }
  } catch (error) {
    if (child.exitCode === null) child.kill()
    await session.exit
    capture = null
    await rm(dir, { recursive: true, force: true })
    if (error instanceof Error) throw error
    throw new Error('Could not start the stream recorder.', { cause: error })
  }
}

export async function stopLiveCapture(): Promise<Project> {
  const session = capture
  if (!session) throw new Error('There is no live stream capture to stop.')
  session.chat?.close()

  if (session.child.exitCode === null && session.child.stdin?.writable) {
    try {
      session.child.stdin.write('q\n')
    } catch {
      // The stream may have ended between checking exitCode and writing q.
    }
  }
  const result = await Promise.race([
    session.exit,
    new Promise<{ code: number | null; stderr: string }>((resolve) => {
      const timer = setTimeout(() => {
        session.child.kill()
        void session.exit.then(resolve)
      }, 10_000)
      void session.exit.then((closed) => {
        clearTimeout(timer)
        resolve(closed)
      })
    })
  ])
  capture = null

  let info: VideoInfo
  try {
    if ((await stat(session.path)).size < 1024) throw new Error('Capture file is too small.')
    info = await probeVideo(session.path)
  } catch (error) {
    await rm(projectDir(session.id), { recursive: true, force: true })
    throw new Error(captureFailureMessage(result.stderr, result.code), { cause: error })
  }

  if (info.durationSec < MIN_LIVE_CAPTURE_SEC) {
    await rm(projectDir(session.id), { recursive: true, force: true })
    throw new Error(
      `Only ${info.durationSec.toFixed(1)} seconds of the stream were captured. The stream ended before enough video arrived; try starting the capture again.`
    )
  }

  const now = Date.now()
  const project: Project = {
    id: session.id,
    createdAt: now,
    updatedAt: now,
    name: `Live — ${session.title}${result.code === 0 ? '' : ' (partial capture)'}`.slice(0, 120),
    video: info,
    chatActivity: session.chat?.summary(info.durationSec) ?? session.unavailableChat,
    transcript: null,
    clips: [],
    prompt: '',
    videoType: 'auto'
  }
  try {
    await saveProject(project)
    return project
  } catch (error) {
    await rm(projectDir(session.id), { recursive: true, force: true })
    throw new Error('The video was recorded but its project could not be saved.', { cause: error })
  }
}

export async function cancelLiveCapture(): Promise<void> {
  const session = capture
  if (!session) return
  session.chat?.close()
  capture = null
  if (session.child.exitCode === null && session.child.stdin?.writable) {
    session.child.kill()
  }
  await session.exit.catch(() => undefined)
  await rm(projectDir(session.id), { recursive: true, force: true })
}
