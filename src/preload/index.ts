import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AnalyzeOptions,
  CaptionVideoOptions,
  AppSettings, ThumbnailDraft, ThumbnailGenerateRequest, YouTubeDiscoverOptions, YouTubeVideo,
  Clip,
  CustomFont,
  ExportOptions,
  BackgroundReframeEvent,
  BatchItemSource,
  BatchQueueState,
  ExportProgress,
  ExportResult,
  GpuEncoderStatus,
  ImportProgress,
  NleExportOptions,
  NleExportResult,
  PersonalisationSummary,
  PipelineProgress,
  Project,
  ProjectSummary,
  StreamChatOptions,
  SettingsUpdate,
  TimelineData,
  UpdateCheckResult,
  UpdateDownloadState
} from '@shared/types'
import type { OpenRouterCatalog } from '@shared/openrouter'
import type { LicenseSnapshot } from '@shared/license'
import type { VoiceOption } from '@shared/voices'
import type { DubEstimate } from '@shared/dubPlan'

const api = {
  /** 'es' or 'en', known before the first paint. */
  uiLanguage: ipcRenderer.sendSync('i18n:language') as 'es' | 'en',
  checkSubscriptionSetup: (): Promise<{ message: string; requestsToday: number }> => ipcRenderer.invoke('settings:checkSubscription'),
  checkLocalWhisperSetup: (): Promise<{ message: string }> => ipcRenderer.invoke('settings:checkLocalWhisper'),
  listOpenRouterModels: (refresh = false): Promise<OpenRouterCatalog> => ipcRenderer.invoke('openrouter:models', refresh),
  checkOpenRouterKey: (key?: string): Promise<{ message: string }> => ipcRenderer.invoke('openrouter:checkKey', key),
  installLocalWhisper: (model: 'small' | 'large-v3', pythonPath: string): Promise<{ pythonPath: string; modelPath: string }> =>
    ipcRenderer.invoke('settings:installLocalWhisper', model, pythonPath),
  cancelLocalWhisperInstall: (): Promise<void> => ipcRenderer.invoke('settings:cancelLocalWhisperInstall'),
  onLocalWhisperInstallProgress: (cb: (p: ImportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: ImportProgress): void => cb(p)
    ipcRenderer.on('whisper:installProgress', listener)
    return () => ipcRenderer.removeListener('whisper:installProgress', listener)
  },
  selectVideo: (): Promise<string | null> => ipcRenderer.invoke('dialog:selectVideo'),
  selectDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:selectDirectory'),
  selectVideos: (): Promise<string[]> => ipcRenderer.invoke('dialog:selectVideos'),

  createProject: (videoPath: string): Promise<Project> => ipcRenderer.invoke('project:create', videoPath),
  createProjectFromUrl: (url: string): Promise<Project> =>
    ipcRenderer.invoke('project:createFromUrl', url),
  startLiveCapture: (url: string, chat?: StreamChatOptions): Promise<void> =>
    ipcRenderer.invoke('project:startLiveCapture', url, chat),
  onChatStatus: (cb: (message: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string): void => cb(message)
    ipcRenderer.on('capture:chatStatus', listener)
    return () => ipcRenderer.removeListener('capture:chatStatus', listener)
  },
  stopLiveCapture: (): Promise<Project> => ipcRenderer.invoke('project:stopLiveCapture'),
  createChatClip: (id: string, revision: number, peak: number): Promise<{ project: Project; clipId: string }> =>
    ipcRenderer.invoke('project:chatClip', id, revision, peak),
  cancelLiveCapture: (): Promise<void> => ipcRenderer.invoke('project:cancelLiveCapture'),
  analyzeProject: (projectId: string, options: AnalyzeOptions): Promise<Project> =>
    ipcRenderer.invoke('project:analyze', projectId, options),
  captionWholeVideo: (projectId: string, options: CaptionVideoOptions): Promise<Project> =>
    ipcRenderer.invoke('project:captionWholeVideo', projectId, options),
  cancelAnalyze: (projectId: string): Promise<void> =>
    ipcRenderer.invoke('project:cancelAnalyze', projectId),
  listProjects: (): Promise<ProjectSummary[]> => ipcRenderer.invoke('project:list'),
  loadProject: (id: string): Promise<Project> => ipcRenderer.invoke('project:load', id),
  deleteProject: (id: string): Promise<void> => ipcRenderer.invoke('project:delete', id),
  renameProject: (id: string, name: string): Promise<Project> => ipcRenderer.invoke('project:rename', id, name),
  relinkVideo: (projectId: string): Promise<Project> =>
    ipcRenderer.invoke('project:relinkVideo', projectId),
  updateClip: (projectId: string, clip: Clip): Promise<Project> =>
    ipcRenderer.invoke('project:updateClip', projectId, clip),
  selectVoiceover: (projectId: string, clipId: string): Promise<string | null> =>
    ipcRenderer.invoke('clip:selectVoiceover', projectId, clipId),
  separateClipVoice: (projectId: string, clipId: string): Promise<{ path: string; sourcePath: string; start: number; end: number }> =>
    ipcRenderer.invoke('clip:separateVoice', projectId, clipId),
  onVoiceSeparationProgress: (cb: (p: { progress: number; message: string }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: { progress: number; message: string }): void => cb(p)
    ipcRenderer.on('voice-separation:progress', listener)
    return () => ipcRenderer.removeListener('voice-separation:progress', listener)
  },
  ensureReframe: (projectId: string, clipId: string, retryLayout = false): Promise<Project> =>
    ipcRenderer.invoke('clip:ensureReframe', projectId, clipId, retryLayout),
  updateTranscriptWord: (
    projectId: string,
    segmentId: number,
    wordIndex: number,
    text: string
  ): Promise<Project> =>
    ipcRenderer.invoke('project:updateTranscriptWord', projectId, segmentId, wordIndex, text),

  exportClip: (projectId: string, opts: ExportOptions): Promise<ExportResult> =>
    ipcRenderer.invoke('clip:export', projectId, opts),
  cancelExport: (clipId: string): Promise<void> => ipcRenderer.invoke('clip:cancelExport', clipId),
  selectBackgroundImage: (projectId: string, clipId: string): Promise<string | null> =>
    ipcRenderer.invoke('clip:selectBackgroundImage', projectId, clipId),
  transcribeVoiceover: (projectId: string, clipId: string): Promise<Project> =>
    ipcRenderer.invoke('clip:transcribeVoiceover', projectId, clipId),
  transcribeGameDialogue: (projectId: string, clipId: string, clear: boolean): Promise<Project> =>
    ipcRenderer.invoke('clip:transcribeGameDialogue', projectId, clipId, clear),
  translateDialogueCaptions: (projectId: string, clipId: string, language: string | null): Promise<Project> =>
    ipcRenderer.invoke('clip:translateCaptions', projectId, clipId, language),
  exportEdit: (projectId: string, opts: NleExportOptions): Promise<NleExportResult> =>
    ipcRenderer.invoke('clip:exportEdit', projectId, opts),

  getPersonalisation: (): Promise<PersonalisationSummary> => ipcRenderer.invoke('personalisation:get'),
  setPersonalisationEnabled: (enabled: boolean): Promise<PersonalisationSummary> =>
    ipcRenderer.invoke('personalisation:setEnabled', enabled),
  resetPersonalisation: (): Promise<PersonalisationSummary> => ipcRenderer.invoke('personalisation:reset'),

  getBatchQueue: (): Promise<BatchQueueState> => ipcRenderer.invoke('batch:state'),
  addToBatch: (sources: BatchItemSource[], options: AnalyzeOptions): Promise<BatchQueueState> =>
    ipcRenderer.invoke('batch:add', sources, options),
  startBatch: (): Promise<BatchQueueState> => ipcRenderer.invoke('batch:start'),
  pauseBatch: (): Promise<BatchQueueState> => ipcRenderer.invoke('batch:pause'),
  cancelBatchItem: (id: string): Promise<BatchQueueState> => ipcRenderer.invoke('batch:cancel', id),
  removeBatchItem: (id: string): Promise<BatchQueueState> => ipcRenderer.invoke('batch:remove', id),
  retryBatchItem: (id: string): Promise<BatchQueueState> => ipcRenderer.invoke('batch:retry', id),
  clearFinishedBatch: (): Promise<BatchQueueState> => ipcRenderer.invoke('batch:clearFinished'),
  onBatchState: (cb: (state: BatchQueueState) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, state: BatchQueueState): void => cb(state)
    ipcRenderer.on('batch:state', listener)
    return () => ipcRenderer.removeListener('batch:state', listener)
  },
  generateCaption: (projectId: string, clipId: string): Promise<Project> =>
    ipcRenderer.invoke('clip:generateCaption', projectId, clipId),
  translateCaptions: (projectId: string, clipId: string, options: { language: string; doNotTranslate?: string[] }): Promise<Project> =>
    ipcRenderer.invoke('clip:translate', projectId, clipId, options),
  estimateDub: (projectId: string, clipId: string, choice: { model: string; voice: string }): Promise<DubEstimate> =>
    ipcRenderer.invoke('clip:dubEstimate', projectId, clipId, choice),
  dubClip: (projectId: string, clipId: string, choice: { model: string; voice: string }): Promise<Project> =>
    ipcRenderer.invoke('clip:dub', projectId, clipId, choice),
  onDubProgress: (cb: (p: { clipId: string; done: number; total: number }) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: { clipId: string; done: number; total: number }): void => cb(p)
    ipcRenderer.on('dub:progress', listener)
    return () => ipcRenderer.removeListener('dub:progress', listener)
  },
  /** The real OS, for choosing caption fallback fonts the export will also use. */
  osPlatform: process.platform as string,

  getTimeline: (videoPath: string, startSec: number, endSec: number): Promise<TimelineData> =>
    ipcRenderer.invoke('video:timeline', videoPath, startSec, endSec),

  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  buyAiCredits: (pack: 1 | 2 | 3 = 1): Promise<void> => ipcRenderer.invoke('credits:buyAi', pack),
  openPricing: (): Promise<void> => ipcRenderer.invoke('license:openPricing'),
  listElevenVoices: (): Promise<VoiceOption[]> => ipcRenderer.invoke('eleven:voices'),
  previewElevenVoice: (url: string): Promise<string> => ipcRenderer.invoke('eleven:preview', url),
  getImageCredits: (): Promise<number | null> => ipcRenderer.invoke('credits:imageBalance'),
  buyImageCredits: (pack: 1 | 2 = 1): Promise<void> => ipcRenderer.invoke('credits:buyImages', pack),
  getLicense: (): Promise<LicenseSnapshot> => ipcRenderer.invoke('license:get'),
  refreshLicense: (): Promise<LicenseSnapshot> => ipcRenderer.invoke('license:refresh'),
  activateLicense: (key: string): Promise<LicenseSnapshot> => ipcRenderer.invoke('license:activate', key),
  deactivateLicense: (): Promise<LicenseSnapshot> => ipcRenderer.invoke('license:deactivate'),
  setLicenseCloud: (value: boolean): Promise<LicenseSnapshot> => ipcRenderer.invoke('license:setCloud', value),
  discoverYouTube: (term: string, region: string, options?: YouTubeDiscoverOptions): Promise<YouTubeVideo[]> => ipcRenderer.invoke('youtube:discover', term, region, options),
  discoverYouTubeTrending: (): Promise<YouTubeVideo[]> => ipcRenderer.invoke('youtube:trending'),
  designThumbnail: (projectId: string, clipId: string): Promise<ThumbnailDraft> => ipcRenderer.invoke('thumbnail:design', projectId, clipId),
  generateThumbnail: (projectId: string, clipId: string, request: ThumbnailGenerateRequest): Promise<string> => ipcRenderer.invoke('thumbnail:generate', projectId, clipId, request),
  saveThumbnail: (bytes: Uint8Array): Promise<string | null> => ipcRenderer.invoke('thumbnail:save', bytes),
  updateSettings: (update: SettingsUpdate): Promise<AppSettings> => ipcRenderer.invoke('settings:update', update),
  listFonts: (): Promise<CustomFont[]> => ipcRenderer.invoke('fonts:list'),
  addFonts: (): Promise<CustomFont[]> => ipcRenderer.invoke('fonts:add'),
  removeFont: (fileName: string): Promise<CustomFont[]> => ipcRenderer.invoke('fonts:remove', fileName),
  importCookiesFile: (): Promise<AppSettings> => ipcRenderer.invoke('cookies:import'),
  clearCookiesFile: (): Promise<AppSettings> => ipcRenderer.invoke('cookies:clear'),
  selectBrandingLogo: (): Promise<AppSettings> => ipcRenderer.invoke('branding:selectLogo'),
  /** Audio files in the music folder chosen in Settings (empty when none). */
  listMusicTracks: (): Promise<Array<{ name: string; path: string }>> => ipcRenderer.invoke('music:list'),
  chooseMusicFolder: (): Promise<AppSettings> => ipcRenderer.invoke('music:chooseFolder'),
  checkForUpdates: (): Promise<UpdateCheckResult> => ipcRenderer.invoke('updates:check'),
  downloadUpdate: (): Promise<UpdateDownloadState> => ipcRenderer.invoke('updates:download'),
  getUpdateDownloadState: (): Promise<UpdateDownloadState> => ipcRenderer.invoke('updates:state'),
  openUpdateInstaller: (): Promise<void> => ipcRenderer.invoke('updates:openInstaller'),
  cancelUpdateDownload: (): Promise<void> => ipcRenderer.invoke('updates:cancel'),
  installUpdate: (): Promise<void> => ipcRenderer.invoke('updates:install'),
  updateFromSource: (): Promise<void> => ipcRenderer.invoke('updates:updateFromSource'),
  onSourceUpdateProgress: (cb: (p: ImportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: ImportProgress): void => cb(p)
    ipcRenderer.on('update:sourceProgress', listener)
    return () => ipcRenderer.removeListener('update:sourceProgress', listener)
  },
  onUpdateDownloadState: (cb: (p: UpdateDownloadState) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: UpdateDownloadState): void => cb(p)
    ipcRenderer.on('update:state', listener)
    return () => ipcRenderer.removeListener('update:state', listener)
  },
  downloadGpuFfmpeg: (): Promise<GpuEncoderStatus> => ipcRenderer.invoke('settings:downloadGpuFfmpeg'),
  onGpuProgress: (cb: (p: ImportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: ImportProgress): void => cb(p)
    ipcRenderer.on('gpu:progress', listener)
    return () => ipcRenderer.removeListener('gpu:progress', listener)
  },

  showItemInFolder: (path: string): Promise<void> => ipcRenderer.invoke('shell:showItemInFolder', path),

  onPipelineProgress: (cb: (p: PipelineProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: PipelineProgress): void => cb(p)
    ipcRenderer.on('pipeline:progress', listener)
    return () => ipcRenderer.removeListener('pipeline:progress', listener)
  },
  onBackgroundReframe: (cb: (e: BackgroundReframeEvent) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, e: BackgroundReframeEvent): void => cb(e)
    ipcRenderer.on('clip:backgroundReframe', listener)
    return () => ipcRenderer.removeListener('clip:backgroundReframe', listener)
  },
  onExportProgress: (cb: (p: ExportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: ExportProgress): void => cb(p)
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  },
  onImportProgress: (cb: (p: ImportProgress) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, p: ImportProgress): void => cb(p)
    ipcRenderer.on('import:progress', listener)
    return () => ipcRenderer.removeListener('import:progress', listener)
  },

  /** Build a media:// URL the renderer can use in <video>/<img> tags. */
  mediaUrl: (absolutePath: string): string => `media://file/${encodeURIComponent(absolutePath)}`,

  /**
   * Absolute path for a dropped File. Electron removed File.path under the
   * sandbox, so drag-and-drop has to resolve the path through webUtils here in
   * the preload rather than reading it off the File in the renderer.
   */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),

  /** OS platform, for platform-specific chrome (mac vibrancy, drag regions). */
  platform: process.env.CUTAWAN_FORCE_GLASS ? 'darwin' : process.platform
}

export type CutawanApi = typeof api

contextBridge.exposeInMainWorld('cutawan', api)
