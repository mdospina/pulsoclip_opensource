import { discoverTrending, discoverYouTube } from './youtubeDiscovery'
import { listVoices, previewVoice } from './elevenVoices'
import { activateLicense, cloudRoute, deactivateLicense, getImageCredits, getLicense, imageCreditsCheckoutUrl, refreshLicense, setLicenseCloud } from './license'
import { brandingLogoDataUrl, designThumbnail } from './thumbnailDesign'
import { generateAiThumbnail } from './thumbnailGenerate'
import { imageKind } from '@shared/thumbnailFormat'
import { checkLocalWhisperSetup, checkSubscriptionSetup } from './subscription'
import { checkOpenRouterKey, listOpenRouterModels } from './openrouter'
import { cancelLocalWhisperInstall, installLocalWhisper, type LocalWhisperModel } from './localWhisper'
import { separateClipVoice } from './voiceSeparation'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import type {
  AnalyzeOptions,
  BatchItemSource,
  CaptionVideoOptions,
  Clip,
  ExportOptions,
  NleExportOptions,
  PipelineProgress,
  Project,
  StreamChatOptions,
  SettingsUpdate,
  ThumbnailGenerateRequest,
  YouTubeDiscoverOptions
} from '@shared/types'
import { isVideoFile, VIDEO_EXTENSIONS } from '@shared/video'
import { exportClipEdit } from './nleExport'
import { BatchQueue } from './batchQueue'
import {
  getPersonalisationSummary,
  isLearningEdit,
  recordClipAction,
  resetPersonalisation,
  setPersonalisationEnabled
} from './personalisation'
import { DEFAULT_CAPTION_STYLE_ID } from '@shared/captionStyles'
import { sizeTargetBytesFromMb } from '@shared/uploadBudget'
import { mergeClipSave, needsReframe } from '@shared/reframe'
import { analyzeProject, createProject, createProjectFromUrl } from './pipeline'
import { startLiveCapture, stopLiveCapture, cancelLiveCapture } from './pipeline/liveCapture'
import { captionWholeVideo } from './pipeline/wholeVideo'
import { downloadGpuFfmpeg } from './pipeline/encoders'
import { probeVideo } from './pipeline/ffmpeg'
import { getTimeline } from './pipeline/timeline'
import { renderClip } from './pipeline/render'
import { ensureClipReframe } from './pipeline/reframe'
import { cancelBackgroundReframes, startBackgroundReframes } from './pipeline/backgroundReframe'
import { generateSocialCaption } from './pipeline/socialCaption'
import { translateSegments } from './pipeline/translateCaptions'
import { captionLines } from '@shared/captionTranscript'
import { transcribeGameDialogue } from './pipeline/gameDialogue'
import { transcribeVoiceover } from './pipeline/voiceoverCaptions'
import { translateClip, type TranslateOptions } from './pipeline/translate'
import { dubClip, estimateDub, type DubVoiceChoice } from './pipeline/dub'
import { condenseDubLines } from './pipeline/dubScript'
import { ELEVEN_MODEL, DUB_VOICES, dubSupport } from '@shared/dubPlan'
import { addCustomFonts, listCustomFonts, removeCustomFont, renderFontsDir } from './fonts'
import { clipMusicPath, listMusicTracks } from './music'
import { clearImportCookiesFile, installImportCookiesFile } from './cookies'
import { checkForUpdates, downloadUpdate, installUpdate, updateFromSource, getUpdateDownloadState, onUpdateDownloadState, openUpdateInstaller, cancelUpdateDownload } from './updates'
import { UpdateActivity } from './updateActivity'
import { isMediaPathAllowed } from './mediaAccess'
import { tr } from './i18n'
import { trialWatermarkPath } from './trialWatermark'
import { brandingForExport } from '@shared/trialWatermark'
import { sanitizeFileName, uniqueOutputPath } from './exportPath'
import { deleteProject, listProjects, loadProject, projectDir, updateProject } from './projects'
import {
  getApiKey, getUiLanguage, reapplyEndpoints, getElevenLabsKey, getElevenVoiceId, getYouTubeKey,
  getAiProvider,
  getAnalysisCredential,
  getBrandingSettings,
  getBrandVoiceSettings,
  getExportPreferences,
  getModelPreferences,
  getMusicFolder,
  rendererSettingsUpdate,
  getSettings,
  missingCredentialName,
  updateSettings
} from './settings'

const runningAnalyses = new Map<string, AbortController>()
const runningExports = new Map<string, AbortController>()

export const ANALYSIS_CANCELLED_MESSAGE = 'Analysis cancelled'
export const EXPORT_CANCELLED_MESSAGE = 'Export cancelled'


/** How far apart durations may be for a relinked file to count as the same video. */
const RELINK_DURATION_TOLERANCE_SEC = 2

const VIDEO_FILTERS = [{ name: 'Videos', extensions: [...VIDEO_EXTENSIONS] }]

async function pickVideoFile(sender: Electron.WebContents, title: string): Promise<string | null> {
  // Headless/CI hook (like CUTAWAN_SMOKE): skip the native dialog.
  if (process.env.CUTAWAN_SELECT_VIDEO) return process.env.CUTAWAN_SELECT_VIDEO
  const win = BrowserWindow.fromWebContents(sender)
  const result = await dialog.showOpenDialog(win!, {
    title,
    properties: ['openFile'],
    filters: VIDEO_FILTERS
  })
  return result.canceled ? null : result.filePaths[0]
}

/**
 * Analyse a project under its lock, cancellable from 'project:cancelAnalyze'
 * and, for batch items, from the queue's own signal. Shared by the
 * single-video flow and the batch queue so both behave the same.
 */
async function runAnalysis(
  projectId: string,
  options: AnalyzeOptions,
  onProgress: (p: PipelineProgress) => void,
  signal?: AbortSignal
): Promise<Project> {
  if (runningAnalyses.has(projectId)) {
    throw new Error('This project is already being analyzed.')
  }
  const controller = new AbortController()
  const forward = (): void => controller.abort()
  if (signal?.aborted) controller.abort()
  signal?.addEventListener('abort', forward, { once: true })
  runningAnalyses.set(projectId, controller)
  cancelBackgroundReframes(projectId)
  try {
    const project = await loadProject(projectId)
    if (project.sourceMissing) {
      throw new Error(
        `The source video is missing (${project.video.path}). Relink it before generating clips.`
      )
    }
    return await analyzeProject(project, options, onProgress, controller.signal)
  } catch (err) {
    if (controller.signal.aborted) throw new Error(ANALYSIS_CANCELLED_MESSAGE, { cause: err })
    throw err
  } finally {
    signal?.removeEventListener('abort', forward)
    runningAnalyses.delete(projectId)
  }
}

/** Record a learning action without holding up the IPC reply. */
function learn(projectId: string, clip: Clip, action: 'exported' | 'edited'): void {
  void recordClipAction(projectId, clip, action).catch((err) => console.error('Could not record clip action:', err))
}

let batchQueue: BatchQueue | null = null

/** The batch queue, created on first use (it reads its saved state once). */
function getBatchQueue(): BatchQueue {
  batchQueue ??= new BatchQueue({
    filePath: join(app.getPath('userData'), 'batch-queue.json'),
    importFile: (path) => createProject(path),
    importUrl: (url, onProgress, signal) => createProjectFromUrl(url, onProgress, signal),
    analyze: (projectId, options, onProgress, signal) => runAnalysis(projectId, options, onProgress, signal),
    emit: (state) => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('batch:state', state)
      }
    }
  })
  return batchQueue
}

export function registerIpcHandlers(): void {
  const activity = new UpdateActivity()
  const handle: typeof ipcMain.handle = (channel, listener) => {
    ipcMain.handle(channel, async (event, ...args) => {
      if (channel.startsWith('updates:')) return listener(event, ...args)
      return activity.run(() => listener(event, ...args))
    })
  }
  onUpdateDownloadState((state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) window.webContents.send('update:state', state)
    }
  })
  handle('dialog:selectVideo', async (event) => {
    return pickVideoFile(event.sender, tr('Choose a video'))
  })

  handle('dialog:selectVideos', async (event) => {
    // Headless/CI hook (like CUTAWAN_SELECT_VIDEO): skip the native dialog.
    if (process.env.CUTAWAN_SELECT_VIDEOS) return process.env.CUTAWAN_SELECT_VIDEOS.split(',')
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      title: tr('Choose videos to queue'),
      properties: ['openFile', 'multiSelections'],
      filters: VIDEO_FILTERS
    })
    return result.canceled ? [] : result.filePaths
  })

  handle('dialog:selectDirectory', async (event) => {
    // Headless/CI hook (like CUTAWAN_SMOKE): skip the native dialog.
    if (process.env.CUTAWAN_EXPORT_DIR) return process.env.CUTAWAN_EXPORT_DIR
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      title: tr('Choose export folder'),
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
  })

  handle('project:create', async (_e, videoPath: string) => {
    return createProject(videoPath)
  })

  handle('project:createFromUrl', async (event, url: string) => {
    return createProjectFromUrl(url, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('import:progress', p)
    })
  })

  handle('project:startLiveCapture', async (event, url: string, chat?: StreamChatOptions) => {
    await startLiveCapture(url, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('import:progress', p)
    }, chat, message => {
      if (!event.sender.isDestroyed()) event.sender.send('capture:chatStatus', message)
    })
  })

  handle('project:stopLiveCapture', async () => stopLiveCapture())
  handle('project:cancelLiveCapture', async () => cancelLiveCapture())

  handle('project:analyze', async (event, projectId: string, options: AnalyzeOptions) => {
    const analysed = await runAnalysis(projectId, options, (p) => {
      if (!event.sender.isDestroyed()) event.sender.send('pipeline:progress', p)
    })
    // Show the clips now; the top clips' layouts finish in the background.
    void startBackgroundReframes(analysed, (state) => {
      if (!event.sender.isDestroyed()) event.sender.send('clip:backgroundReframe', state)
    })
    return analysed
  })

  handle(
    'project:captionWholeVideo',
    async (event, projectId: string, options: CaptionVideoOptions) => {
      // Shares the analysis lock and cancel path: both flows own the same
      // project and neither may run while the other is transcribing it.
      if (runningAnalyses.has(projectId)) {
        throw new Error('This project is already being processed.')
      }
      const controller = new AbortController()
      runningAnalyses.set(projectId, controller)
      cancelBackgroundReframes(projectId)
      try {
        const project = await loadProject(projectId)
        if (project.sourceMissing) {
          throw new Error(
            `The source video is missing (${project.video.path}). Relink it before captioning.`
          )
        }
        return await captionWholeVideo(
          project,
          options,
          (p) => {
            if (!event.sender.isDestroyed()) event.sender.send('pipeline:progress', p)
          },
          controller.signal
        )
      } catch (err) {
        if (controller.signal.aborted) throw new Error(ANALYSIS_CANCELLED_MESSAGE, { cause: err })
        throw err
      } finally {
        runningAnalyses.delete(projectId)
      }
    }
  )

  handle('project:cancelAnalyze', async (_e, projectId: string) => {
    runningAnalyses.get(projectId)?.abort()
  })

  handle('project:list', async () => listProjects())
  handle('project:load', async (_e, id: string) => loadProject(id))
  handle('project:delete', async (_e, id: string) => {
    cancelBackgroundReframes(id)
    return deleteProject(id)
  })

  handle('project:updateClip', async (_e, projectId: string, clip: Clip) => {
    let edited: Clip | null = null
    const updated = await updateProject(projectId, (project) => {
      const idx = project.clips.findIndex((c) => c.id === clip.id)
      if (idx === -1) throw new Error('Clip not found')
      const saved = project.clips[idx]
      // The renderer may save a copy it took before a lazy reframe analysis
      // landed on disk. The analysis result belongs to main: keep it rather
      // than letting the stale copy erase the focus track.
      project.clips[idx] = mergeClipSave(clip, saved, project.videoType)
      if (isLearningEdit(saved, project.clips[idx])) edited = project.clips[idx]
    })
    if (edited) learn(projectId, edited, 'edited')
    return updated
  })

  handle('clip:selectBackgroundImage', async (event, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    if (!project.clips.some((clip) => clip.id === clipId)) throw new Error('Clip not found')
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      title: tr('Choose a background image'),
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    })
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    const extension = extname(picked).toLowerCase()
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) throw new Error('Choose a PNG, JPG or WebP image.')
    const dir = join(projectDir(projectId), 'backgrounds')
    await mkdir(dir, { recursive: true })
    const destination = join(dir, `${clipId}-${randomUUID()}${extension}`)
    await copyFile(picked, destination)
    return destination
  })

  handle('clip:selectVoiceover', async (event, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    if (!project.clips.some((clip) => clip.id === clipId)) throw new Error('Clip not found')
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      title: tr('Choose your voice recording'),
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'wma'] }]
    })
    const picked = result.filePaths[0]
    if (result.canceled || !picked) return null
    const extension = extname(picked).toLowerCase()
    if (!['.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac', '.wma'].includes(extension)) {
      throw new Error('Choose a supported audio recording (WAV, MP3, M4A, AAC, OGG, FLAC or WMA).')
    }
    const dir = join(projectDir(projectId), 'voiceovers')
    await mkdir(dir, { recursive: true })
    const destination = join(dir, `${clipId}-${randomUUID()}${extension}`)
    await copyFile(picked, destination)
    return destination
  })

  handle('clip:separateVoice', async (event, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find(item => item.id === clipId)
    if (!clip) throw new Error('Clip not found.')
    if (project.sourceMissing) throw new Error('Relink the source video before separating its audio.')
    const settings = await getSettings()
    return separateClipVoice(project, clip, settings.subscription.pythonPath, progress => {
      if (!event.sender.isDestroyed()) event.sender.send('voice-separation:progress', progress)
    })
  })

  handle('clip:ensureReframe', async (_e, projectId: string, clipId: string, retryLayout?: boolean) => {
    return ensureClipReframe(projectId, clipId, undefined, retryLayout === true)
  })

  handle('project:chatClip', async (_e, projectId: string, revision: number, peak: number) => {
    const clipId = `chat-${revision}-${peak}`
    const project = await updateProject(projectId, p => {
      if (p.sourceMissing || revision !== (p.sourceRevision ?? 0) || !Number.isFinite(peak) || peak < 0 || peak >= p.video.durationSec)
        throw new Error('The moment is outside the current source video.')
      if (p.clips.some(clip => clip.id === clipId)) return
      const start = Math.max(0, peak - 15), end = Math.min(p.video.durationSec, peak + 10)
      p.clips.push({
        id: clipId, origin: 'chat-peak', title: `Chat reaction · ${Math.floor(peak / 60)}:${String(Math.floor(peak % 60)).padStart(2, '0')}`,
        suggestedStart: start, suggestedEnd: end, hook: '', summary: 'Selected from a peak in chat activity.',
        viralityScore: 0, viralityReason: '', visualSummary: null, hashtags: [], focusTrack: null,
        thumbnailPath: null, broll: [], reframeStatus: 'done',
        edit: { start, end, aspect: '9:16', reframeMode: 'fit-letterbox', framing: 'manual', focusX: .5,
          captionsEnabled: !!p.transcript?.segments.length, captionStyleId: DEFAULT_CAPTION_STYLE_ID, showTitle: false,
          autoZoom: false, tightenCuts: false }
      })
    })
    return { project, clipId }
  })

  handle('project:rename', async (_e, projectId: string, name: string) => {
    return updateProject(projectId, (project) => {
      project.name = name.trim() || project.name
    })
  })

  handle(
    'project:updateTranscriptWord',
    async (_e, projectId: string, segmentId: number, wordIndex: number, text: string) => {
      let touched: Clip[] = []
      const updated = await updateProject(projectId, (project) => {
        const segment = project.transcript?.segments.find((s) => s.id === segmentId)
        const word = segment?.words[wordIndex]
        if (!segment || !word) throw new Error('Transcript word not found')
        word.sourceText ??= word.text
        word.text = text.trim()
        segment.text = segment.words
          .map((w) => w.text)
          .filter((t) => t.length > 0)
          .join(' ')
        // A caption fix is an edit of every clip that shows the word.
        const mid = (word.start + word.end) / 2
        touched = project.clips.filter((c) => mid >= c.edit.start && mid <= c.edit.end)
      })
      for (const clip of touched) learn(projectId, clip, 'edited')
      return updated
    }
  )

  handle('project:relinkVideo', async (event, projectId: string) => {
    const project = await loadProject(projectId)
    const picked = await pickVideoFile(event.sender, `Locate "${project.video.fileName}"`)
    if (!picked) return project

    const video = await probeVideo(picked)
    if (Math.abs(video.durationSec - project.video.durationSec) > RELINK_DURATION_TOLERANCE_SEC) {
      throw new Error(
        `That file is ${video.durationSec.toFixed(0)}s long but this project's video was ` +
          `${project.video.durationSec.toFixed(0)}s. The transcript and clips would not line up — ` +
          'pick the same video.'
      )
    }
    cancelBackgroundReframes(projectId)
    return updateProject(projectId, (fresh) => {
      fresh.video = video
      fresh.sourceMissing = false
      fresh.sourceRevision = (fresh.sourceRevision ?? 0) + 1
      delete fresh.discoveryReport
      delete fresh.chatActivity
      delete fresh.editorialRanking
      // Matching duration does not prove identical pictures or speakers.
      for (const clip of fresh.clips) {
        clip.reframeStatus = 'pending'
        delete clip.editorial
      }
    })
  })

  handle('clip:export', async (event, projectId: string, opts: ExportOptions) => {
    let project: Project = await loadProject(projectId)
    const found = project.clips.find((c) => c.id === opts.clipId)
    if (!found) throw new Error('Clip not found')
    let clip: Clip = found
    if (project.sourceMissing) {
      throw new Error(`The source video is missing (${project.video.path}). Relink it to export.`)
    }
    if (runningExports.has(clip.id)) throw new Error('This clip is already exporting.')

    const suffix = clip.edit.aspect === 'original' ? '' : ` (${clip.edit.aspect.replace(':', 'x')})`
    const outputPath = uniqueOutputPath(opts.outputDir, `${sanitizeFileName(clip.title)}${suffix}`)
    const prefs = getExportPreferences()
    const sizeTargetBytes = sizeTargetBytesFromMb(prefs.sizeTargetMb)
    const licence = getLicense()
    const branding = brandingForExport(getBrandingSettings(), licence, trialWatermarkPath())
    const controller = new AbortController()
    runningExports.set(clip.id, controller)
    try {
      // A clip exported straight from the grid may never have been opened,
      // so its speaker framing has not been analysed yet. Do that first: the
      // export must frame the clip the way the editor would have shown it.
      if (needsReframe(clip)) {
        if (!event.sender.isDestroyed()) {
          event.sender.send('export:progress', { clipId: clip.id, progress: 0, message: 'Analysing framing…' })
        }
      }
      // Also join explicit retries of already-completed layouts.
      project = await ensureClipReframe(projectId, clip.id, controller.signal)
      clip = project.clips.find((c) => c.id === opts.clipId) ?? clip
      const rendered = await renderClip({
        clip,
        source: project.video,
        transcript: project.transcript,
        outputPath,
        encoder: prefs.encoder,
        quality: prefs.quality,
        sizeTargetBytes,
        branding: {
          ...branding,
          imagePath: branding.imagePath && existsSync(branding.imagePath) ? branding.imagePath : null
        },
        fontsDirPath: await renderFontsDir(),
        musicPath: await clipMusicPath(clip, getMusicFolder()),
        signal: controller.signal,
        onProgress: (fraction) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('export:progress', { clipId: clip.id, progress: fraction, message: 'Rendering…' })
          }
        }
      })
      learn(projectId, clip, 'exported')
      return {
        clipId: clip.id,
        outputPath: rendered.outputPath,
        bytes: rendered.bytes,
        ...(rendered.check ? { check: rendered.check } : {}),
        ...(rendered.captionNotice ? { captionNotice: rendered.captionNotice } : {}),
        ...(sizeTargetBytes !== undefined
          ? {
              sizeTargetBytes,
              downscaled: rendered.sizePlan?.downscaled ?? false,
              overBudget: rendered.sizePlan?.overBudget ?? false
            }
          : {})
      }
    } catch (err) {
      if (controller.signal.aborted) {
        await rm(outputPath, { force: true }).catch(() => undefined)
        throw new Error(EXPORT_CANCELLED_MESSAGE, { cause: err })
      }
      throw err
    } finally {
      runningExports.delete(clip.id)
    }
  })

  handle('clip:exportEdit', async (_e, projectId: string, opts: NleExportOptions) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === opts.clipId)
    if (!clip) throw new Error('Clip not found')
    if (project.sourceMissing) {
      throw new Error(`The source video is missing (${project.video.path}). Relink it to export.`)
    }
    const result = await exportClipEdit(project, clip, opts.format, opts.outputDir)
    learn(projectId, clip, 'exported')
    return result
  })

  handle('personalisation:get', () => getPersonalisationSummary())
  handle('personalisation:setEnabled', (_e, enabled: boolean) => setPersonalisationEnabled(enabled === true))
  handle('personalisation:reset', () => resetPersonalisation())

  handle('batch:state', async () => {
    const queue = getBatchQueue()
    await queue.load()
    return queue.state()
  })
  handle('batch:add', async (_e, sources: BatchItemSource[], options: AnalyzeOptions) => {
    const valid = (Array.isArray(sources) ? sources : []).filter((source) =>
      (source?.kind === 'file' && typeof source.path === 'string' && isVideoFile(source.path)) ||
      (source?.kind === 'url' && typeof source.url === 'string' && /^https?:\/\/\S+$/.test(source.url.trim())))
      .map((source): BatchItemSource => source.kind === 'url' ? { kind: 'url', url: source.url.trim() } : source)
    if (!valid.length) throw new Error('Nothing to add: choose video files or paste http(s) links.')
    return getBatchQueue().add(valid, options)
  })
  handle('batch:start', () => getBatchQueue().start())
  handle('batch:pause', () => getBatchQueue().pause())
  handle('batch:cancel', (_e, id: string) => getBatchQueue().cancel(id))
  handle('batch:remove', (_e, id: string) => getBatchQueue().remove(id))
  handle('batch:retry', (_e, id: string) => getBatchQueue().retry(id))
  handle('batch:clearFinished', () => getBatchQueue().clearFinished())

  handle('clip:cancelExport', async (_e, clipId: string) => {
    runningExports.get(clipId)?.abort()
  })

  handle('clip:generateCaption', async (_e, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    const apiKey = getAnalysisCredential()
    if (!apiKey) throw new Error(`Add your ${missingCredentialName()} in Settings first.`)
    const caption = await generateSocialCaption(
      apiKey,
      getModelPreferences().analysisModel,
      clip,
      project.transcript,
      getBrandVoiceSettings()
    )
    // Graft only the caption under the lock: edits made while the LLM ran
    // must survive, so never save the pre-call project object.
    return updateProject(projectId, (fresh) => {
      const target = fresh.clips.find((c) => c.id === clipId)
      if (!target) throw new Error('Clip not found')
      target.caption = caption
    })
  })

  handle('clip:transcribeVoiceover', async (_e, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    const recording = clip.edit.voiceoverPath
    if (!recording) throw new Error('Add your recording first.')
    if (!existsSync(recording)) throw new Error('Your voice recording is missing. Add it again.')
    const transcript = await transcribeVoiceover(recording)
    return updateProject(projectId, (fresh) => {
      const found = fresh.clips.find((c) => c.id === clipId)
      if (!found) throw new Error('Clip not found')
      // Only keep it if the recording was not swapped while transcribing.
      if (found.edit.voiceoverPath !== recording) return
      found.voiceoverCaptions = { path: recording, transcript }
    })
  })

  handle('clip:transcribeGameDialogue', async (_e, projectId: string, clipId: string, clear: boolean) => {
    if (clear) {
      return updateProject(projectId, (fresh) => {
        const found = fresh.clips.find((c) => c.id === clipId)
        if (!found) throw new Error('Clip not found')
        found.gameTranscript = null
        found.captionTranslation = null
      })
    }
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    if (project.sourceMissing) throw new Error('Relink the source video before transcribing it.')
    const gameTranscript = await transcribeGameDialogue(project, clip)
    return updateProject(projectId, (fresh) => {
      const found = fresh.clips.find((c) => c.id === clipId)
      if (!found) throw new Error('Clip not found')
      found.gameTranscript = gameTranscript
      // Translations belong to the lines they were made from.
      found.captionTranslation = null
    })
  })

  handle('clip:translateCaptions', async (_e, projectId: string, clipId: string, language: string | null) => {
    const target = language?.trim() ?? ''
    if (!target) {
      // Back to the original transcript text.
      return updateProject(projectId, (fresh) => {
        const found = fresh.clips.find((c) => c.id === clipId)
        if (!found) throw new Error('Clip not found')
        found.captionTranslation = null
      })
    }
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    const transcript = project.transcript
    if (!transcript) throw new Error('Transcribe this video before translating its captions.')
    const apiKey = getAnalysisCredential()
    if (!apiKey) throw new Error(`Add your ${missingCredentialName()} in Settings first.`)
    const lines = captionLines(transcript, { hideStreamer: clip.edit.captionHideStreamer, gameTranscript: clip.gameTranscript }).segments
      .filter((s) => s.end >= clip.edit.start && s.start <= clip.edit.end && s.text.trim().length > 0)
      .map((s) => ({ id: s.id, text: s.text.trim() }))
    if (lines.length === 0) throw new Error('There are no caption lines to translate in this clip.')
    const translated = await translateSegments(apiKey, getModelPreferences().analysisModel, lines, target)
    return updateProject(projectId, (fresh) => {
      const found = fresh.clips.find((c) => c.id === clipId)
      if (!found) throw new Error('Clip not found')
      found.captionTranslation = { language: target, segments: translated }
    })
  })

  // --- Caption translation and AI voice dub (translate.ts, dub.ts) -------
  handle('clip:translate', async (_e, projectId: string, clipId: string, options: TranslateOptions) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    if (!project.transcript) throw new Error('This project has no transcript to translate.')
    const apiKey = getAnalysisCredential()
    if (!apiKey) throw new Error(`Add your ${missingCredentialName()} in Settings first.`)
    const translation = await translateClip(apiKey, getModelPreferences().analysisModel, clip, project.transcript, options)
    // Graft under the lock, like the post caption: edits made meanwhile stay.
    return updateProject(projectId, (fresh) => {
      const target = fresh.clips.find((c) => c.id === clipId)
      if (!target) throw new Error('Clip not found')
      target.translation = translation
    })
  })

  const dubChoice = (choice: { model: string; voice: string }): DubVoiceChoice => {
    if (choice.model === ELEVEN_MODEL.id) {
      if (!getElevenLabsKey() || !getElevenVoiceId()) throw new Error('Configure your ElevenLabs key and Voice ID in Settings.')
      return { model: ELEVEN_MODEL, provider: 'elevenlabs', voice: getElevenVoiceId() }
    }
    const support = dubSupport(getAiProvider())
    if (!support.available || !support.provider) throw new Error(support.reason ?? 'AI voice dubbing is not available on this AI connection.')
    const model = support.models.find((m) => m.id === choice.model) ?? support.models[0]
    const voice = DUB_VOICES.some((v) => v.id === choice.voice) ? choice.voice : DUB_VOICES[0].id
    return { provider: support.provider, model, voice }
  }

  handle('clip:dubEstimate', async (_e, projectId: string, clipId: string, choice: { model: string; voice: string }) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    return estimateDub(clip, project.transcript, join(projectDir(projectId), 'dub-cache'), dubChoice(choice))
  })

  handle('clip:dub', async (event, projectId: string, clipId: string, choice: { model: string; voice: string }) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    const resolved = dubChoice(choice)
    const eleven = resolved.provider === 'elevenlabs'
    const apiKey = eleven ? getElevenLabsKey() : getAnalysisCredential()
    if (!apiKey) throw new Error(`Add your ${missingCredentialName()} in Settings first.`)
    const language = clip.translation?.language ?? ''
    const dub = await dubClip(apiKey, clip, project.transcript, join(projectDir(projectId), 'dub-cache'), resolved, {
      condense: eleven ? undefined : (items) => condenseDubLines(apiKey, getModelPreferences().analysisModel, language, items),
      onProgress: (done, total) => {
        if (!event.sender.isDestroyed()) event.sender.send('dub:progress', { clipId, done, total })
      }
    })
    return updateProject(projectId, (fresh) => {
      const target = fresh.clips.find((c) => c.id === clipId)
      if (!target) throw new Error('Clip not found')
      // Dubbing again keeps the speed the user set; those controls re-time audio and cost nothing.
      target.dub = { ...dub, ...(target.dub?.rate !== undefined ? { rate: target.dub.rate } : {}), ...(target.dub?.fillSlots ? { fillSlots: true } : {}) }
    })
  })

  handle('video:timeline', async (_e, videoPath: string, startSec: number, endSec: number) => {
    // Same trust boundary as media://: only registered project media.
    if (!isMediaPathAllowed(videoPath)) throw new Error('Not a project video')
    return getTimeline(videoPath, startSec, endSec)
  })

  handle('settings:downloadGpuFfmpeg', async (event) => {
    return downloadGpuFfmpeg((p) => {
      if (!event.sender.isDestroyed()) event.sender.send('gpu:progress', p)
    })
  })

  handle('settings:checkSubscription', () => checkSubscriptionSetup())
  handle('settings:checkLocalWhisper', () => checkLocalWhisperSetup())
  handle('openrouter:models', (_e, refresh?: boolean) => listOpenRouterModels(refresh === true))
  handle('openrouter:checkKey', (_e, key?: string) => checkOpenRouterKey(key))
  handle('settings:installLocalWhisper', async (event, model: LocalWhisperModel, pythonPath: string) => {
    const result = await installLocalWhisper(model, pythonPath, progress => {
      if (!event.sender.isDestroyed()) event.sender.send('whisper:installProgress', progress)
    })
    await updateSettings({ subscription: { pythonPath: result.pythonPath, whisperModelPath: result.modelPath } })
    return result
  })
  handle('settings:cancelLocalWhisperInstall', () => cancelLocalWhisperInstall())
  handle('settings:get', async () => getSettings())
  handle('license:openPricing', async () => { await shell.openExternal('https://pulsoclip.online/pricing.html') })
  handle('credits:buyAi', async (_event, pack?: number) => { await shell.openExternal(await imageCreditsCheckoutUrl(Number(pack) || 1, 'ai')) })
  handle('eleven:voices', async () => {
    const voices = await listVoices()
    // On credits there is no voice to paste, so the first one of the list is picked until the person chooses.
    if (cloudRoute() && !getElevenVoiceId() && voices.length > 0) updateSettings({ elevenVoiceId: voices[0].id })
    return voices
  })
  handle('eleven:preview', (_e, url: string) => previewVoice(String(url ?? '')))
  ipcMain.on('i18n:language', (event) => { event.returnValue = getUiLanguage() })
  handle('credits:imageBalance', () => getImageCredits())
  handle('credits:buyImages', async (_event, pack?: number) => { await shell.openExternal(await imageCreditsCheckoutUrl(pack === 2 ? 2 : 1)) })
  handle('license:get', () => getLicense())
  handle('license:refresh', () => refreshLicense(true))
  handle('license:activate', (_event, key: string) => activateLicense(String(key ?? '')))
  handle('license:deactivate', () => { const result = deactivateLicense(); void result.then(() => reapplyEndpoints()); return result })
  handle('license:setCloud', (_event, value: boolean) => { const snapshot = setLicenseCloud(value === true); reapplyEndpoints(); return snapshot })
  handle('youtube:discover', (_event, term: string, region: string, options?: YouTubeDiscoverOptions) => discoverYouTube(getYouTubeKey(), term, region, options ?? {}))
  handle('youtube:trending', () => discoverTrending(getYouTubeKey()))
  handle('thumbnail:design', async (_event, projectId: string, clipId: string) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find(c => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    return designThumbnail(project, clip)
  })
  handle('thumbnail:generate', async (_event, projectId: string, clipId: string, request: ThumbnailGenerateRequest) => {
    const project = await loadProject(projectId)
    const clip = project.clips.find(c => c.id === clipId)
    if (!clip) throw new Error('Clip not found')
    const cloud = cloudRoute()
    return generateAiThumbnail(getApiKey(), clip.title, request, request.includeLogo ? await brandingLogoDataUrl() : null, fetch, cloud ? { base: cloud.base, instanceId: cloud.instanceId } : null)
  })
  handle('thumbnail:save', async (_event, data: Uint8Array) => {
    const kind = data instanceof Uint8Array && data.length <= 12_000_000 ? imageKind(data) : null
    if (!kind) throw new Error('La miniatura debe ser un PNG o un JPG válido.')
    const ext = kind === 'jpeg' ? 'jpg' : 'png'
    const result = await dialog.showSaveDialog({ defaultPath: 'Miniatura.' + ext, filters: [{ name: kind === 'jpeg' ? 'JPG' : 'PNG', extensions: kind === 'jpeg' ? ['jpg', 'jpeg'] : ['png'] }] })
    if (result.canceled || !result.filePath) return null
    const path = result.filePath
    if (!(kind === 'jpeg' ? /\.jpe?g$/i : /\.png$/i).test(path)) throw new Error('Guarda la miniatura con extensión .' + ext + '.')
    await writeFile(path, data)
    return path
  })
  handle('settings:update', async (_e, update: SettingsUpdate) => updateSettings(rendererSettingsUpdate(update, getMusicFolder())))

  handle('fonts:list', async () => listCustomFonts())

  handle('fonts:add', async (event) => {
    // Headless/CI hook (like CUTAWAN_SELECT_VIDEO): skip the native dialog.
    let paths: string[]
    if (process.env.CUTAWAN_SELECT_FONTS) {
      paths = process.env.CUTAWAN_SELECT_FONTS.split(',')
    } else {
      const win = BrowserWindow.fromWebContents(event.sender)
      const result = await dialog.showOpenDialog(win!, {
        title: tr('Choose font files'),
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Fonts', extensions: ['ttf', 'otf'] }]
      })
      if (result.canceled) return listCustomFonts()
      paths = result.filePaths
    }
    return addCustomFonts(paths)
  })

  handle('fonts:remove', async (_e, fileName: string) => removeCustomFont(fileName))

  handle('cookies:import', async (event) => {
    if (process.env.CUTAWAN_COOKIES_FILE) {
      await installImportCookiesFile(process.env.CUTAWAN_COOKIES_FILE)
      return getSettings()
    }
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      title: tr('Import cookies file'),
      properties: ['openFile'],
      filters: [{ name: 'Cookies', extensions: ['txt'] }]
    })
    if (result.canceled || result.filePaths.length === 0) return getSettings()
    await installImportCookiesFile(result.filePaths[0])
    return getSettings()
  })

  handle('music:list', async () => listMusicTracks(getMusicFolder()))

  handle('music:chooseFolder', async (event) => {
    // Headless/CI hook: skip the native dialog.
    let picked: string | null
    if (process.env.CUTAWAN_MUSIC_FOLDER) {
      picked = process.env.CUTAWAN_MUSIC_FOLDER
    } else {
      const win = BrowserWindow.fromWebContents(event.sender)
      const result = await dialog.showOpenDialog(win!, {
        title: tr('Choose a folder of background music'),
        properties: ['openDirectory']
      })
      picked = result.canceled ? null : result.filePaths[0]
    }
    if (!picked) return getSettings()
    return updateSettings({ musicFolder: picked })
  })

  handle('cookies:clear', async () => {
    await clearImportCookiesFile()
    return getSettings()
  })

  handle('branding:selectLogo', async (event) => {
    // Headless/CI hook: skip the native dialog.
    let picked: string | null
    if (process.env.CUTAWAN_SELECT_LOGO) {
      picked = process.env.CUTAWAN_SELECT_LOGO
    } else {
      const win = BrowserWindow.fromWebContents(event.sender)
      const result = await dialog.showOpenDialog(win!, {
        title: tr('Choose a watermark or logo image'),
        properties: ['openFile'],
        filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }]
      })
      picked = result.canceled ? null : result.filePaths[0]
    }
    if (!picked) return getSettings()

    // Copy into userData so the logo survives the source file moving and is
    // reachable through the media:// allowlist for the preview.
    const dir = join(app.getPath('userData'), 'branding')
    await mkdir(dir, { recursive: true })
    const dest = join(dir, `logo-${Date.now()}${extname(picked).toLowerCase()}`)
    await copyFile(picked, dest)
    const previous = getBrandingSettings().imagePath
    if (previous && previous.startsWith(dir) && basename(previous) !== basename(dest)) {
      await rm(previous, { force: true }).catch(() => undefined)
    }
    return updateSettings({ branding: { imagePath: dest, enabled: true } })
  })

  handle('updates:check', async () => checkForUpdates())

  handle('updates:state', () => getUpdateDownloadState())
  handle('updates:download', () => downloadUpdate())
  handle('updates:cancel', () => cancelUpdateDownload())
  handle('updates:openInstaller', () => openUpdateInstaller())
  handle('updates:install', () => { activity.requireIdle(); installUpdate() })

  handle('updates:updateFromSource', async (event) => {
    activity.requireIdle()
    return updateFromSource((p) => {
      if (!event.sender.isDestroyed()) event.sender.send('update:sourceProgress', p)
    })
  })

  handle('shell:showItemInFolder', async (_e, path: string) => {
    shell.showItemInFolder(path)
  })
}
