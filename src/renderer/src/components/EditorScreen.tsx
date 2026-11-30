import ThumbnailDesigner from './ThumbnailDesigner'
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react'
import {
  Captions,
  CaseUpper,
  Check,
  Clapperboard,
  Copy,
  Crop,
  ExternalLink,
  GalleryVerticalEnd,
  ImagePlus,
  Languages,
  Loader2,
  Mic2,
  Music,
  Quote,
  ScanFace,
  Stamp,
  Scissors,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X
} from 'lucide-react'
import type { TimelineData, TimeRange } from '@shared/types'
import { buildTimelineScale, timelineFolds } from '@shared/timelineScale'
import { JoinedMomentsNote } from './JoinedMoments'
import { isWholeVideoClip } from '@shared/wholeVideo'
import { captionLines } from '@shared/captionTranscript'
import { needsReframe, userClipEdit } from '@shared/reframe'
import { automaticLayoutShots, validLayoutShots } from '@shared/contentType'
import { useStore } from '../store'
import PreviewPlayer from './PreviewPlayer'
import CompositionControls from './CompositionControls'
import TimelineEditor from './TimelineEditor'
import { cutRange, keepsPlayback } from '@shared/editOps'
import { trackClip } from '@shared/editHistory'
import { EditorialExplanation, EditorialScore } from './EditorialSummary'
import { editorialAssessmentCurrent } from '@shared/editorialRanking'
import TranscriptEditor from './TranscriptEditor'
import TranslationSection from './TranslationSection'
import { ExportButton } from './ClipsScreen'
import SizeTargetControls from './SizeTargetControls'
import EditExportMenu from './EditExportMenu'
import { CAPTION_STYLES, captionEmojiEnabled, getCaptionStyle, resolveCaptionStyle } from '@shared/captionStyles'
import { AnimatedStyleSample } from './AnimatedCaptionLayer'
import { DEFAULT_TITLE_STYLE, TITLE_SHOW_SEC, TITLE_STYLES } from '@shared/titleLayout'
import { clipTimelineParts } from '@shared/clipTimeline'
import { wordsInRange } from '@shared/captionLayout'
import { pickMusicTrack } from '@shared/audioMix'
import { useMusicTracks } from '../lib/musicTracks'
import { formatBytes, formatTimecode } from '../lib/format'
import type { AspectRatio, BrollItem, BrollMode, Clip, FramingMode, ReframeMode, WatermarkMask } from '@shared/types'

/**
 * Edits longer than this get a warning on the tighten-cuts toggle: over a
 * whole video it splits the timeline into hundreds of segments, and the render
 * cost is not obvious from a toggle labelled "remove pauses".
 */
const TIGHTEN_WARN_SEC = 240
const DEFAULT_WATERMARK_MASK: WatermarkMask = {
  enabled: false,
  mode: 'blur',
  x: 0.2,
  y: 0.62,
  width: 0.6,
  height: 0.1,
  strength: 12
}

const ASPECTS: Array<{ value: AspectRatio; label: string }> = [
  { value: '9:16', label: '9:16' },
  { value: '1:1', label: '1:1' },
  { value: '16:9', label: '16:9' },
  { value: 'original', label: 'Original' }
]

export default function EditorScreen(): React.JSX.Element {
  const project = useStore((s) => s.project)
  const selectedClipId = useStore((s) => s.selectedClipId)
  const updateClip = useStore((s) => s.updateClip)
  const updateClipLocal = useStore((s) => s.updateClipLocal)
  const exportClip = useStore((s) => s.exportClip)
  const cancelExport = useStore((s) => s.cancelExport)
  const exports = useStore((s) => s.exports)
  const customFonts = useStore((s) => s.customFonts)
  const brandColors = useStore((s) => s.settings?.branding.colors)
  const ensureReframe = useStore((s) => s.ensureReframe)
  const reframeError = useStore((s) => s.reframeError)
  const settingsMusicFolder = useStore((s) => s.settings?.musicFolder ?? null)
  const musicTracks = useMusicTracks()

  const clip = project?.clips.find((c) => c.id === selectedClipId) ?? null

  const videoPath = project?.video.path
  const sourceMissing = project?.sourceMissing ?? false
  const windowStart = clip ? Math.max(0, clip.suggestedStart - 15) : 0
  const windowEnd =
    project && clip
      ? Math.min(project.video.durationSec, clip.suggestedEnd + 15)
      : 0

  // A long cut (a clip joined from distant moments) is folded on the
  // timeline. The fold is held where it was for the length of a drag, so the
  // bar does not rearrange itself under the pointer as an edge moves.
  const [heldFolds, setHeldFolds] = useState<TimeRange[] | null>(null)
  const liveFolds = useMemo(
    () => (clip ? timelineFolds(clip.edit, windowStart, windowEnd) : []),
    [clip, windowStart, windowEnd]
  )
  const [transcriptCopyStatus, setTranscriptCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle')
  const [tab, setTab] = useState<EditorTab>('clip')
  const [advanced, setAdvanced] = useState(readAdvanced)
  const chooseAdvanced = (value: boolean): void => {
    setAdvanced(value)
    try { localStorage.setItem(ADVANCED_KEY, value ? '1' : '0') } catch { /* not persisted */ }
  }
  const [voiceoverBusy, setVoiceoverBusy] = useState(false)
  const [voiceoverError, setVoiceoverError] = useState<string | null>(null)
  const [separationBusy, setSeparationBusy] = useState(false)
  const [separationError, setSeparationError] = useState<string | null>(null)
  const [separationProgress, setSeparationProgress] = useState<{ progress: number; message: string } | null>(null)
  useEffect(() => window.cutawan.onVoiceSeparationProgress(setSeparationProgress), [])
  const folds = heldFolds ?? liveFolds
  const scale = useMemo(() => buildTimelineScale(windowStart, windowEnd, folds), [windowStart, windowEnd, folds])

  // Filmstrip + waveform for each pane of the trim window (cached in the main
  // process). Keyed so a stale window's data never renders for the current clip.
  const paneKeys = scale.panes.map((pane) => `${videoPath}|${pane.start.toFixed(2)}|${pane.end.toFixed(2)}`)
  const timelineKey = paneKeys.join('\n')
  const [loadedTimelines, setLoadedTimelines] = useState<Record<string, TimelineData>>({})
  // Which panes are already held, read by the effect without depending on the
  // data it fills (so a fold or a drag back does not re-fetch them).
  const loadedKeys = useRef(new Set<string>())
  useEffect(() => {
    if (!videoPath || sourceMissing) return
    let alive = true
    const wanted = new Set(timelineKey.split('\n'))
    for (const key of wanted) {
      if (loadedKeys.current.has(key)) continue
      // The last two fields: a file path can itself contain "|".
      const [from, to] = key.split('|').slice(-2)
      window.cutawan
        .getTimeline(videoPath, Number(from), Number(to))
        .then((data) => {
          if (!alive) return
          // Keep only the current panes: each fold, drag or clip switch is a
          // new set of keys, and old windows' filmstrips are never shown again.
          loadedKeys.current = new Set([...loadedKeys.current].filter((k) => wanted.has(k)))
          loadedKeys.current.add(key)
          setLoadedTimelines((loaded) => ({
            ...Object.fromEntries(Object.entries(loaded).filter(([k]) => wanted.has(k))),
            [key]: data
          }))
        })
        .catch(() => undefined) // timeline is progressive enhancement
    }
    return () => {
      alive = false
    }
  }, [videoPath, sourceMissing, timelineKey])
  const timelines = paneKeys.map((key) => loadedTimelines[key] ?? null)

  // Clips outside the pipeline's top tier arrive without speaker framing;
  // opening one is what triggers the analysis (see shared/reframe.ts).
  const clipId = clip?.id ?? null
  const reframePending = clip ? needsReframe(clip) : false
  // Undo history starts from the clip as opened, whichever screen led here
  // (whole-video projects open straight into the editor).
  useEffect(() => {
    const opened = useStore.getState().project?.clips.find((c) => c.id === clipId)
    if (opened) trackClip(opened)
  }, [clipId])
  useEffect(() => {
    if (clipId && !sourceMissing) void ensureReframe(clipId)
    // Later trim changes trigger analysis after updateClip has saved them.
  }, [clipId, sourceMissing, ensureReframe])

  // The line a cold open would replay (the same plan the preview and export use).
  const coldOpenRange = clip?.edit.coldOpen && project ? clipTimelineParts(clip, project.transcript).coldOpen : null
  const coldOpen = coldOpenRange && project?.transcript
    ? { ...coldOpenRange, text: wordsInRange(project.transcript, coldOpenRange.start, coldOpenRange.end).map((w) => w.text).join(' ') }
    : null

  if (!project || !clip) return <div />

  // A full-video edit has no virality score, hashtags or B-roll behind it —
  // nothing found it, so those panels would only show empty AI furniture.
  const wholeVideo = isWholeVideoClip(clip)
  const assessmentCurrent = editorialAssessmentCurrent(clip, project.transcript)
  const separatedAudioCurrent = Boolean(
    clip.edit.separatedAudioPath &&
    clip.edit.separatedAudioSourcePath === project.video.path &&
    (clip.edit.separatedAudioStart ?? Infinity) <= clip.edit.start + 0.05 &&
    (clip.edit.separatedAudioEnd ?? -Infinity) >= clip.edit.end - 0.05
  )

  const set = (edit: Partial<Clip['edit']>): void => {
    void updateClip({ ...clip, edit: userClipEdit(clip.edit, edit) })
  }
  const setLocal = (edit: Partial<Clip['edit']>): void => {
    updateClipLocal({ ...clip, edit: userClipEdit(clip.edit, edit) })
  }
  const setMaskLocal = (patch: Partial<WatermarkMask>): void => {
    const current = clip.edit.watermarkMask ?? DEFAULT_WATERMARK_MASK
    const next = { ...current, ...patch }
    next.width = Math.max(0.05, Math.min(1, next.width))
    next.height = Math.max(0.03, Math.min(1, next.height))
    next.x = Math.max(0, Math.min(1 - next.width, next.x))
    next.y = Math.max(0, Math.min(1 - next.height, next.y))
    setLocal({ watermarkMask: next })
  }
  const saveLocalClip = (): void => {
    const current = useStore.getState().project?.clips.find((item) => item.id === clip.id)
    if (current) void updateClip(current)
  }
  const chooseVoiceover = async (): Promise<void> => {
    if (voiceoverBusy) return
    setVoiceoverBusy(true)
    setVoiceoverError(null)
    try {
      const path = await window.cutawan.selectVoiceover(project.id, clip.id)
      if (path) {
        await updateClip({
          ...clip,
          edit: userClipEdit(clip.edit, {
            voiceoverPath: path,
            voiceoverOffsetSec: clip.edit.voiceoverOffsetSec ?? 0,
            voiceoverGainDb: clip.edit.voiceoverGainDb ?? 0
          })
        })
      }
    } catch (error) {
      setVoiceoverError(error instanceof Error ? error.message : String(error))
    } finally {
      setVoiceoverBusy(false)
    }
  }
  const separateVoice = async (): Promise<void> => {
    if (separationBusy) return
    setSeparationBusy(true)
    setSeparationError(null)
    setSeparationProgress({ progress: 0, message: 'Starting local voice separation…' })
    try {
      const result = await window.cutawan.separateClipVoice(project.id, clip.id)
      await updateClip({
        ...clip,
        edit: userClipEdit(clip.edit, {
          separatedAudioPath: result.path,
          separatedAudioSourcePath: result.sourcePath,
          separatedAudioStart: result.start,
          separatedAudioEnd: result.end,
          useSeparatedAudio: false,
          separatedAudioSpeechOnly: true,
          removeOriginalVoice: false
        })
      })
    } catch (error) {
      setSeparationError(error instanceof Error ? error.message : String(error))
    } finally {
      setSeparationBusy(false)
    }
  }
  const updateBroll = (id: string, patch: Partial<BrollItem>): void => {
    void updateClip({
      ...clip,
      broll: clip.broll.map((b) => (b.id === id ? { ...b, ...patch } : b))
    })
  }

  const copyTranscript = async (): Promise<void> => {
    const cuts = clip.edit.cuts ?? []
    const text = project.transcript?.segments
      .flatMap((segment) => segment.words)
      .filter((word) => {
        const midpoint = (word.start + word.end) / 2
        return midpoint >= clip.edit.start && midpoint <= clip.edit.end &&
          !cuts.some((cut) => midpoint >= cut.start && midpoint <= cut.end)
      })
      .map((word) => word.text.trim())
      .filter(Boolean)
      .join(' ')
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setTranscriptCopyStatus('copied')
      window.setTimeout(() => setTranscriptCopyStatus('idle'), 1800)
    } catch {
      setTranscriptCopyStatus('error')
    }
  }
  const removeBroll = (id: string): void => {
    void updateClip({ ...clip, broll: clip.broll.filter((b) => b.id !== id) })
  }

  const entry = exports[clip.id]
  const capExceeded =
    entry?.status === 'done' &&
    entry.sizeTargetBytes != null &&
    entry.bytes != null &&
    entry.bytes > entry.sizeTargetBytes
  const cropDisabled = clip.edit.aspect === 'original'
  const hasShotLayout = validLayoutShots(clip.visualLayout, clip.edit.start, clip.edit.end)
  const automaticLayout = automaticLayoutShots(clip).length > 0

  return (
    <div className="flex h-full min-h-0">
      <div className="flex min-h-0 flex-1 flex-col p-6">
        <PreviewPlayer project={project} clip={clip} />
      </div>

      <aside className="flex w-[420px] shrink-0 flex-col border-l border-white/[0.06] bg-surface-900/85">
        <div className="shrink-0 space-y-4 px-5 pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <input
              value={clip.title}
              onChange={(e) => updateClipLocal({ ...clip, title: e.target.value })}
              onBlur={() => void updateClip(clip)}
              className="w-full text-ellipsis rounded-lg border border-transparent bg-transparent px-1 py-0.5 text-[15px] font-semibold focus:border-surface-600 focus:bg-surface-850 focus:outline-none"
            />
            <p className="mt-1 px-1 text-xs leading-relaxed text-zinc-500">
              {wholeVideo ? 'The whole video. The title names the exported file.' : clip.summary}
            </p>
          </div>
          {wholeVideo ? (
            <span
              data-testid="whole-video-badge"
              className="shrink-0 rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-[11px] font-medium text-zinc-400"
            >
              Full video
            </span>
          ) : (
            <EditorialScore clip={clip} current={assessmentCurrent} size="lg" />
          )}
        </div>

        <div className="flex items-center justify-between gap-3 text-[11px] text-zinc-500">
          <div role="tablist" aria-label="Editor sections" className="flex min-w-0 flex-1 gap-1 rounded-xl border border-white/[0.06] bg-surface-950/60 p-1">
            {EDITOR_TABS.map(({ id, label, icon: TabIcon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                data-testid={`editor-tab-${id}`}
                onClick={() => setTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 font-display text-xs transition ${
                  tab === id ? 'bg-white/[0.08] text-zinc-50 shadow-sm ring-1 ring-white/[0.08]' : 'text-zinc-500 hover:text-zinc-200'
                }`}
              >
                <TabIcon size={14} className={tab === id ? 'text-[var(--color-pulse)]' : ''} />
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={advanced}
            aria-label={advanced ? 'Show only the essentials' : 'Show every control'}
            data-testid="editor-mode-toggle"
            onClick={() => chooseAdvanced(!advanced)}
            title={advanced ? 'Showing every control. Click for the essentials only.' : 'Showing the essentials. Click to show every control.'}
            className={`shrink-0 rounded-xl border p-2.5 transition ${
              advanced ? 'border-white/30 bg-white/[0.07] text-zinc-100' : 'border-white/[0.08] text-zinc-400 hover:text-zinc-100'
            }`}
          >
            <SlidersHorizontal size={15} />
          </button>
        </div>
        </div>

        <TabContext.Provider value={tab}>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5">
        <TabPane tab="clip">
          {advanced && !wholeVideo && <EditorialExplanation clip={clip} current={assessmentCurrent} />}
          {advanced && !wholeVideo && <JoinedMomentsNote clip={clip} />}
        </TabPane>

        <Section icon={Scissors} title="Trim" tab="clip">
          <TimelineEditor
            clip={clip}
            scale={scale}
            timelines={timelines}
            fps={project.video.fps || 30}
            onDragState={(dragging) => setHeldFolds(dragging ? liveFolds : null)}
            // Timeline edits never touch layout fields, so they save as-is
            // (userClipEdit would mark the layout as manually chosen).
            onLocal={(edit) => updateClipLocal({ ...clip, edit })}
            onSave={(edit) => {
              const live = useStore.getState().project?.clips.find((c) => c.id === clip.id) ?? clip
              void updateClip({ ...live, edit })
            }}
          />
          <div className="mt-3">
            <Toggle
              label="Tighten cuts — remove pauses and filler words"
              checked={clip.edit.tightenCuts}
              onChange={(v) => {
                // Pause removal must not remove the last playable span.
                if (keepsPlayback({ ...clip, edit: { ...clip.edit, tightenCuts: v } }, project.transcript)) set({ tightenCuts: v })
              }}
            />
            {clip.edit.end - clip.edit.start > TIGHTEN_WARN_SEC && (
              <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                Over an edit this long, tightening makes hundreds of cuts and a much slower
                render.
              </p>
            )}
          </div>
          <div className="mt-2">
            <Toggle
              label="Auto zoom — punch-ins on emphasis, jump zooms covering cuts"
              checked={clip.edit.autoZoom ?? false}
              disabled={clip.edit.reframeMode !== 'crop' || automaticLayout}
              onChange={(v) => set({ autoZoom: v })}
            />
            {(clip.edit.reframeMode !== 'crop' || automaticLayout) && (
              <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                {automaticLayout ? 'Automatic composition keeps its checked framing; switch to Manual to add zoom.' : 'Auto zoom is only available with fill (crop) reframing.'}
              </p>
            )}
          </div>
        </Section>

        <Section icon={Crop} title="Layout" tab="clip">
          <div className="grid grid-cols-4 gap-1.5">
            {ASPECTS.map((a) => (
              <button
                key={a.value}
                onClick={() => set({ aspect: a.value })}
                className={`rounded-lg border px-2 py-2 text-xs font-medium transition ${
                  clip.edit.aspect === a.value
                    ? 'border-white/30 bg-white/[0.07] text-zinc-100'
                    : 'border-surface-600 text-zinc-400 hover:bg-surface-800'
                }`}
              >
                {a.label}
              </button>
            ))}
          </div>
          {advanced && (<>
          <CompositionControls clip={clip} />
          {!cropDisabled && (
            <>
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {(
                  [
                    { value: 'crop', label: automaticLayout ? 'Auto layout' : 'Fill (crop)' },
                    { value: 'fit-letterbox', label: 'Fit (letterbox)' },
                    { value: 'fit-blur', label: 'Fit + blur' }
                  ] as Array<{ value: ReframeMode; label: string }>
                ).map((m) => (
                  <button
                    key={m.value}
                    onClick={() => set({ reframeMode: m.value })}
                    className={`rounded-lg border px-2 py-2 text-xs font-medium transition ${
                      clip.edit.reframeMode === m.value
                        ? 'border-white/30 bg-white/[0.07] text-zinc-100'
                        : 'border-surface-600 text-zinc-400 hover:bg-surface-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
              {clip.contentType === 'screencast' && clip.edit.reframeMode !== 'crop' && (
                <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                  The full source frame stays visible in this layout.
                </p>
              )}
              {reframePending && (
                <p
                  data-testid="reframe-pending"
                  className="mt-2 flex items-center gap-1.5 text-[11px] leading-relaxed text-zinc-500"
                >
                  {reframeError[clip.id] ? (
                    <>
                      <ScanFace size={12} className="shrink-0" />
                      <span>
                        Speaker framing could not be analysed ({reframeError[clip.id]}).{' '}
                        <button
                          type="button"
                          onClick={() => void ensureReframe(clip.id, true)}
                          className="underline decoration-zinc-600 hover:text-zinc-300"
                        >
                          Retry
                        </button>
                      </span>
                    </>
                  ) : (
                    <>
                      <Loader2 size={12} className="shrink-0 animate-spin" />
                      Preparing framing and content layout… You can keep editing while this
                      finishes. Layout choices you make now are kept.
                    </>
                  )}
                </p>
              )}
              {clip.edit.reframeMode === 'crop' && (
                <>
                  {(clip.focusTrack || hasShotLayout) && (
                    <div className="mt-3 grid grid-cols-2 gap-1.5">
                      {(
                        [
                          { value: 'auto', label: 'Automatic' },
                          { value: 'manual', label: 'Manual' }
                        ] as Array<{ value: FramingMode; label: string }>
                      ).map((f) => (
                        <button
                          key={f.value}
                          onClick={() => set({ framing: f.value })}
                          className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-medium transition ${
                            clip.edit.framing === f.value
                              ? 'border-white/30 bg-white/[0.07] text-zinc-100'
                              : 'border-surface-600 text-zinc-400 hover:bg-surface-800'
                          }`}
                        >
                          {f.value === 'auto' && <ScanFace size={13} />}
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                  {automaticLayout ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                      Automatic composition preserves the important content in each shot. Choose Manual to set your own crop, or Fit to show the full source.
                    </p>
                  ) : clip.edit.framing === 'auto' && clip.focusTrack ? (
                    <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                      {clip.focusTrack.length === 1
                        ? 'Following 1 tracked speaker position — the crop pans smoothly as the speaker moves and cuts on camera or speaker changes.'
                        : `Following ${clip.focusTrack.length} tracked speaker positions — the crop pans smoothly as the speaker moves and cuts on camera or speaker changes.`}
                    </p>
                  ) : (
                    <div className="mt-3">
                      <div className="mb-1.5 flex justify-between text-[11px] text-zinc-500">
                        <span>Focus left</span>
                        <span>Focus right</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={Math.round(clip.edit.focusX * 100)}
                        onChange={(e) => setLocal({ focusX: Number(e.target.value) / 100 })}
                        onMouseUp={() => void updateClip(clip)}
                        onTouchEnd={() => void updateClip(clip)}
                        className="w-full"
                      />
                    </div>
                  )}
                </>
              )}
            </>
          )}
          </>)}
        </Section>

        <TabPane tab="more"><ThumbnailDesigner key={clip.id} projectId={project.id} clipId={clip.id} /></TabPane>
        {advanced && (<>
        <Section icon={Stamp} title="Your watermark" tab="more">
          <MyWatermarkControls />
        </Section>

        <Section icon={Crop} title="Watermark mask" tab="more">
          <Toggle
            label="Hide a watermark baked into the video"
            checked={clip.edit.watermarkMask?.enabled ?? false}
            onChange={(enabled) => set({ watermarkMask: { ...(clip.edit.watermarkMask ?? DEFAULT_WATERMARK_MASK), enabled } })}
          />
          {(clip.edit.watermarkMask?.enabled ?? false) && (
            <>
              <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                Adjust the dashed area over the watermark. The mask appears in the preview and export.
              </p>
              <div className="mt-3 grid grid-cols-3 gap-1.5">
                {(['blur', 'pixelate', 'solid'] as const).map((mode) => (
                  <button
                    key={mode}
                    onClick={() => set({ watermarkMask: { ...(clip.edit.watermarkMask ?? DEFAULT_WATERMARK_MASK), mode } })}
                    className={`rounded-lg border px-2 py-2 text-xs font-medium transition ${
                      (clip.edit.watermarkMask?.mode ?? 'blur') === mode
                        ? 'border-white/30 bg-white/[0.07] text-zinc-100'
                        : 'border-surface-600 text-zinc-400 hover:bg-surface-800'
                    }`}
                  >
                    {mode === 'blur' ? 'Blur' : mode === 'pixelate' ? 'Pixelate' : 'Solid bar'}
                  </button>
                ))}
              </div>
              <div className="mt-3 space-y-3">
                <MaskSlider label="Left" value={clip.edit.watermarkMask?.x ?? DEFAULT_WATERMARK_MASK.x}
                  max={1 - (clip.edit.watermarkMask?.width ?? DEFAULT_WATERMARK_MASK.width)}
                  onChange={(x) => setMaskLocal({ x })} onCommit={saveLocalClip} />
                <MaskSlider label="Top" value={clip.edit.watermarkMask?.y ?? DEFAULT_WATERMARK_MASK.y}
                  max={1 - (clip.edit.watermarkMask?.height ?? DEFAULT_WATERMARK_MASK.height)}
                  onChange={(y) => setMaskLocal({ y })} onCommit={saveLocalClip} />
                <MaskSlider label="Width" value={clip.edit.watermarkMask?.width ?? DEFAULT_WATERMARK_MASK.width}
                  min={0.05} max={1} onChange={(width) => setMaskLocal({ width })} onCommit={saveLocalClip} />
                <MaskSlider label="Height" value={clip.edit.watermarkMask?.height ?? DEFAULT_WATERMARK_MASK.height}
                  min={0.03} max={1} onChange={(height) => setMaskLocal({ height })} onCommit={saveLocalClip} />
                {clip.edit.watermarkMask?.mode !== 'solid' && (
                  <MaskSlider label={clip.edit.watermarkMask?.mode === 'pixelate' ? 'Block size' : 'Blur strength'}
                    value={clip.edit.watermarkMask?.strength ?? DEFAULT_WATERMARK_MASK.strength}
                    min={2} max={40} step={1} onChange={(strength) => setMaskLocal({ strength })} onCommit={saveLocalClip} />
                )}
              </div>
            </>
          )}
        </Section>
        </>)}

        <Section icon={Captions} title="Captions" tab="captions">
          <Toggle
            label="Burn in captions"
            checked={clip.edit.captionsEnabled}
            onChange={(v) => set({ captionsEnabled: v })}
          />
          {clip.edit.captionsEnabled && (
            <>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                  <span>Caption size</span>
                  <span>{Math.round((clip.edit.captionScale ?? 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  value={Math.round((clip.edit.captionScale ?? 1) * 100)}
                  onChange={(e) => setLocal({ captionScale: Number(e.target.value) / 100 })}
                  onMouseUp={() => void updateClip(clip)}
                  onTouchEnd={() => void updateClip(clip)}
                  className="w-full"
                />
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                  <span>Caption position (top to bottom)</span>
                  <span>{clip.edit.captionPositionY == null ? 'Automatic' : `${Math.round(clip.edit.captionPositionY * 100)}%`}</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={95}
                  step={1}
                  value={Math.round((clip.edit.captionPositionY ?? 0.74) * 100)}
                  onChange={(e) => setLocal({ captionPositionY: Number(e.target.value) / 100 })}
                  onMouseUp={() => void updateClip(clip)}
                  onTouchEnd={() => void updateClip(clip)}
                  className="w-full"
                />
                {(clip.edit.captionPositionY != null || (clip.edit.captionScale ?? 1) !== 1) && (
                  <button
                    type="button"
                    onClick={() => set({ captionPositionY: null, captionScale: 1 })}
                    className="mt-1.5 text-[11px] text-zinc-400 underline underline-offset-4"
                  >
                    Reset size and position
                  </button>
                )}
              </div>
              {advanced && (
                <>
                  <div className="mt-3" />
                  <Toggle
                    label="Hide the streamer's speech from captions"
                    checked={clip.edit.captionHideStreamer ?? false}
                    onChange={(v) => set({ captionHideStreamer: v })}
                  />
                  <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                    Skips the Spanish transcript lines, the same ones used to remove the streamer's voice, so captions only show the game dialogue. Needs the transcript language set to Spanish.
                  </p>
                  <CaptionTranslateControls clip={clip} />
                </>
              )}
            </>
          )}
          {clip.edit.captionsEnabled && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              {CAPTION_STYLES.filter((preset) => !preset.animation).map((preset) => {
                const style = resolveCaptionStyle(preset.id, brandColors)
                return (
                <button
                  key={preset.id}
                  onClick={() => set({ captionStyleId: preset.id })}
                  className={`rounded-xl border px-3 py-2.5 text-left transition ${
                    clip.edit.captionStyleId === preset.id
                      ? 'border-white/30 bg-white/[0.07]'
                      : 'border-surface-600 hover:bg-surface-800'
                  }`}
                >
                  <div
                    className="text-sm"
                    style={{
                      fontFamily: `'${style.fontFamily}', sans-serif`,
                      fontWeight: style.bold ? 700 : 400,
                      color: style.textColor
                    }}
                  >
                    {style.uppercase ? 'SO I ' : 'so I '}
                    <span
                      style={{
                        color: style.highlightColor,
                        backgroundColor: style.highlightBoxColor ?? 'transparent',
                        borderRadius: 4,
                        padding: style.highlightBoxColor ? '0 3px' : 0
                      }}
                    >
                      {style.uppercase ? 'SAID' : 'said'}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-zinc-500">{preset.name}</div>
                </button>
              )})}
            </div>
          )}
          {clip.edit.captionsEnabled && (
            <div className="mt-3" data-testid="animated-caption-styles">
              <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-500">Animated</div>
              <div className="grid grid-cols-2 gap-2">
                {CAPTION_STYLES.filter((preset) => preset.animation).map((preset) => {
                  const style = resolveCaptionStyle(preset.id, brandColors)
                  return (
                    <button
                      key={preset.id}
                      data-testid={`caption-style-${preset.id}`}
                      onClick={() => set({ captionStyleId: preset.id })}
                      className={`rounded-xl border px-3 py-2 text-left transition ${
                        clip.edit.captionStyleId === preset.id
                          ? 'border-white/30 bg-white/[0.07]'
                          : 'border-surface-600 hover:bg-surface-800'
                      }`}
                    >
                      <AnimatedStyleSample style={style} />
                      <div className="mt-1 text-[11px] text-zinc-500">{preset.name}</div>
                    </button>
                  )
                })}
              </div>
              <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-600">
                Springy motion, gradients, soft shadows and colour emoji. If they cannot be drawn on export,
                the file falls back to the {getCaptionStyle(getCaptionStyle(clip.edit.captionStyleId).animation?.fallbackStyleId ?? 'beast').name} look and says so.
              </p>
            </div>
          )}
          {clip.edit.captionsEnabled && advanced && (
            <div className="mt-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                <Type size={13} /> Caption font
              </div>
              {customFonts.length > 0 ? (
                <select
                  value={clip.edit.captionFontFamily ?? ''}
                  onChange={(e) => set({ captionFontFamily: e.target.value || null })}
                  className="w-full rounded-lg border border-surface-600 bg-surface-850 px-3 py-2 text-xs text-zinc-200 focus:border-white/25 focus:outline-none"
                >
                  <option value="">Style default</option>
                  {customFonts.map((f) => (
                    <option key={f.fileName} value={f.family}>
                      {f.family}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="text-[11px] leading-relaxed text-zinc-500">
                  Using the style’s built-in font. Upload your own fonts in Settings → Custom
                  fonts to pick them here.
                </p>
              )}
            </div>
          )}
          {clip.edit.captionsEnabled && advanced && (
            <div className="mt-3 space-y-2">
              <Toggle
                label="Emphasise keywords"
                checked={clip.edit.emphasis !== false}
                onChange={(v) => set({ emphasis: v })}
              />
              <Toggle
                label="Emoji after some key words"
                testId="emoji-toggle"
                checked={captionEmojiEnabled(clip.edit)}
                disabled={clip.edit.emphasis === false}
                onChange={(v) => set({ emoji: v })}
              />
              <p className="text-[10px] leading-relaxed text-zinc-600">
                {clip.emphasis?.words.length
                  ? 'Key words were picked by the AI review of this clip. '
                  : 'Key words are picked from numbers, names and strong words. '}
                {getCaptionStyle(clip.edit.captionStyleId).animation
                  ? 'Animated styles draw colour emoji, in the preview and the export alike.'
                  : 'Emoji are outline icons in the caption colour: burned-in captions cannot draw colour emoji, so the preview shows exactly what exports.'}
              </p>
            </div>
          )}
        </Section>

        <Section icon={Languages} title="Translation and dub" tab="voice">
          <TranslationSection project={project} clip={clip} simple={!advanced} />
        </Section>

        {advanced && (<>
        <Section icon={Mic2} title="Replace the voice" tab="voice">
          <Toggle
            label="Mute the video's original audio"
            checked={clip.edit.muteOriginalAudio ?? false}
            onChange={(value) => set({ muteOriginalAudio: value })}
          />
          <p className="mb-3 mt-1 text-[11px] leading-relaxed text-zinc-500">
            Silences the audio that comes with the video. Add your own recording below to replace it; without one the export keeps a silent track.
          </p>
          <div className="rounded-lg border border-surface-700 bg-surface-850/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-zinc-200">AI background separation</p>
                <p className="mt-1 text-[11px] text-zinc-500">Runs locally on this clip. First use may download Python, the separator and its model; it can take several minutes and needs free disk space.</p>
              </div>
              <button
                type="button"
                onClick={() => void separateVoice()}
                disabled={separationBusy || sourceMissing}
                className="flex items-center gap-2 rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 transition hover:bg-surface-800 disabled:opacity-50"
              >
                {separationBusy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {clip.edit.separatedAudioPath ? 'Separate again' : 'Create background stem'}
              </button>
            </div>
            {separationBusy && separationProgress && (
              <p className="mt-2 text-[11px] text-zinc-400">{separationProgress.message}</p>
            )}
            {clip.edit.separatedAudioPath && (
              <div className="mt-3 border-t border-surface-700 pt-3">
                <Toggle
                  label="Remove streamer only (keeps game dialogue)"
                  checked={clip.edit.separatedAudioSpeechOnly ?? false}
                  disabled={!separatedAudioCurrent}
                  onChange={(value) => set({ separatedAudioSpeechOnly: value, useSeparatedAudio: false, removeOriginalVoice: false })}
                />
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                  Uses the vocal-free stem only while the transcript has Spanish speech; the original audio, including English game dialogue, plays the rest of the time. Set the transcript language to Spanish. Applied on export.
                </p>
                {clip.edit.separatedAudioSpeechOnly && (
                  <div className="mt-3">
                    <div className="mb-1.5 flex justify-between text-[11px] text-zinc-500">
                      <span>Original audio kept while the streamer talks</span>
                      <span>{clip.edit.streamerResidualPct ?? 0}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={60}
                      step={5}
                      value={clip.edit.streamerResidualPct ?? 0}
                      onChange={(e) => setLocal({ streamerResidualPct: Number(e.target.value) })}
                      onMouseUp={() => void updateClip(clip)}
                      onTouchEnd={() => void updateClip(clip)}
                      className="w-full"
                    />
                    <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
                      At 0% those moments only have the vocal-free stem, which is almost silent when game characters talk over the streamer. Raise it to let some of the original (game dialogue, but also a bit of the streamer) through.
                    </p>
                  </div>
                )}
                <div className="mt-3" />
                <Toggle
                  label="Use background stem everywhere (may remove all dialogue)"
                  checked={clip.edit.useSeparatedAudio ?? false}
                  disabled={!separatedAudioCurrent}
                  onChange={(value) => set({ useSeparatedAudio: value, separatedAudioSpeechOnly: false, removeOriginalVoice: false })}
                />
                <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
                  This separator targets vocals in the mix, so it may remove English game dialogue along with the streamer. Use transcript reduction below to focus on Spanish speech. Some effects or music may also be reduced. If you change this clip's trim beyond the analyzed range, separate it again.
                </p>
                {!separatedAudioCurrent && <p className="mt-2 text-[11px] text-amber-400">This separation does not cover the current source and trim. Separate again to use it.</p>}
              </div>
            )}
            {separationError && <p className="mt-2 text-[11px] text-red-400">{separationError}</p>}
          </div>
          <Toggle
            label="Reduce Spanish streamer voice (transcript)"
            checked={clip.edit.removeOriginalVoice ?? false}
            onChange={(value) => set({ removeOriginalVoice: value, useSeparatedAudio: false, separatedAudioSpeechOnly: false })}
          />
          <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
            Set the transcript language to Spanish. Export reduces centered audio during Spanish
            transcript spans, while English game dialogue stays at full level outside those spans.
            Overlapping game dialogue can also be reduced. The preview keeps the original audio;
            export applies the change. Your transcript and captions stay intact.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => void chooseVoiceover()}
              disabled={voiceoverBusy}
              className="flex items-center gap-2 rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 transition hover:bg-surface-800 disabled:opacity-50"
            >
              {voiceoverBusy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
              {clip.edit.voiceoverPath ? 'Replace recording' : 'Add my recording'}
            </button>
            {clip.edit.voiceoverPath && (
              <button
                type="button"
                onClick={() => set({ voiceoverPath: null })}
                aria-label="Remove voice recording"
                title="Remove voice recording"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-surface-600 text-zinc-400 hover:bg-surface-800 hover:text-zinc-200"
              >
                <X size={14} />
              </button>
            )}
          </div>
          {clip.edit.voiceoverPath && (
            <>
              <VoiceoverCaptionControls clip={clip} />
              <p className="mt-2 truncate text-[11px] text-zinc-500">
                {clip.edit.voiceoverPath.split(/[\\/]/).pop()}
              </p>
              <div className="mt-3">
                <div className="mb-1.5 flex justify-between text-[11px] text-zinc-500">
                  <span>Recording starts at</span>
                  <span>{(clip.edit.voiceoverOffsetSec ?? 0).toFixed(1)} s</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, clip.edit.end - clip.edit.start)}
                  step={0.1}
                  value={Math.min(clip.edit.voiceoverOffsetSec ?? 0, clip.edit.end - clip.edit.start)}
                  onChange={(event) => setLocal({ voiceoverOffsetSec: Number(event.target.value) })}
                  onMouseUp={saveLocalClip}
                  onBlur={saveLocalClip}
                  onTouchEnd={saveLocalClip}
                  className="w-full"
                />
              </div>
              <div className="mt-2">
                <div className="mb-1.5 flex justify-between text-[11px] text-zinc-500">
                  <span>Voice volume</span>
                  <span>{clip.edit.voiceoverGainDb ?? 0} dB</span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={6}
                  step={1}
                  value={clip.edit.voiceoverGainDb ?? 0}
                  onChange={(event) => setLocal({ voiceoverGainDb: Number(event.target.value) })}
                  onMouseUp={saveLocalClip}
                  onBlur={saveLocalClip}
                  onTouchEnd={saveLocalClip}
                  className="w-full"
                />
              </div>
            </>
          )}
          {voiceoverError && <p className="mt-2 text-[11px] text-red-400">{voiceoverError}</p>}
        </Section>

        <Section icon={Clapperboard} title="Opening" tab="clip">
          <Toggle
            label="Hook title at the start"
            checked={clip.edit.showTitle}
            onChange={(v) => set({ showTitle: v })}
          />
          {clip.edit.showTitle && (
            <>
              <div className="mt-2.5 grid grid-cols-3 gap-1.5" data-testid="title-styles">
                {TITLE_STYLES.map((t) => {
                  const look = resolveCaptionStyle(clip.edit.captionStyleId, brandColors, clip.edit.captionFontFamily)
                  const accent = look.highlightBoxColor ?? look.highlightColor
                  const selected = (clip.edit.titleStyle ?? DEFAULT_TITLE_STYLE) === t.id
                  return (
                    <button
                      key={t.id}
                      onClick={() => set({ titleStyle: t.id })}
                      title={t.hint}
                      className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 transition ${
                        selected ? 'border-white/30 bg-white/[0.07]' : 'border-surface-600 hover:bg-surface-800'
                      }`}
                    >
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] leading-tight"
                        style={{
                          fontFamily: `'${look.fontFamily}', sans-serif`,
                          fontWeight: 700,
                          color: t.id === 'bold' ? look.textColor : t.id === 'banner' ? '#111' : '#fff',
                          backgroundColor: t.id === 'card' ? 'rgba(0,0,0,0.75)' : t.id === 'banner' ? accent : 'transparent',
                          textShadow: t.id === 'bold' ? `0 0 3px ${look.outlineColor}, 1px 1px 1px ${look.outlineColor}` : undefined
                        }}
                      >
                        {t.id === 'bold' ? (
                          <>{look.uppercase ? 'THE ' : 'The '}<span style={{ color: accent }}>{look.uppercase ? 'HOOK' : 'hook'}</span></>
                        ) : 'The hook'}
                      </span>
                      <span className="text-[10px] text-zinc-500">{t.name}</span>
                    </button>
                  )
                })}
              </div>
              <div className="mt-2.5">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                  <CaseUpper size={13} /> Hook text
                </div>
                <input
                  value={clip.hook}
                  onChange={(e) => updateClipLocal({ ...clip, hook: e.target.value })}
                  onBlur={() => void updateClip(clip)}
                  className="w-full rounded-lg border border-surface-600 bg-surface-850 px-3 py-2 text-xs text-zinc-200 focus:border-white/25 focus:outline-none"
                />
                <p className="mt-1 text-[10px] leading-relaxed text-zinc-600">
                  Shown for the first {TITLE_SHOW_SEC} seconds{coldOpen ? ', after the cold open' : ''}, balanced over up to three lines inside the top safe area.
                </p>
              </div>
            </>
          )}
          <div className="mt-2">
            <Toggle
              label="Cold open — replay the strongest line first"
              testId="cold-open-toggle"
              checked={clip.edit.coldOpen === true}
              onChange={(v) => set({ coldOpen: v })}
            />
            {clip.edit.coldOpen && (
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-500" data-testid="cold-open-line">
                {coldOpen
                  ? <>Opens on “{coldOpen.text}” ({(coldOpen.end - coldOpen.start).toFixed(1)}s), then plays the clip from the top.</>
                  : 'No line qualifies yet: a cold open needs a spoken line of 1–4 seconds at least 8 seconds into the clip.'}
              </p>
            )}
          </div>
        </Section>

        <Section icon={Music} title="Sound" tab="voice">
          <Toggle
            label="Sound effects — whoosh on cuts, pop on the title"
            testId="sfx-toggle"
            checked={clip.edit.soundEffects === true}
            disabled={!project.video.hasAudio}
            onChange={(v) => set({ soundEffects: v })}
          />
          <div className="mt-2">
            <Toggle
              label="Background music"
              checked={clip.edit.music === true}
              disabled={!project.video.hasAudio || musicTracks.length === 0}
              onChange={(v) => set({ music: v })}
            />
          </div>
          {musicTracks.length === 0 ? (
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
              {settingsMusicFolder
                ? 'The music folder has no audio files.'
                : 'Choose a folder of music you have the rights to in Settings → Export.'}
            </p>
          ) : clip.edit.music && (
            <select
              value={clip.edit.musicTrack && musicTracks.some((t) => t.name === clip.edit.musicTrack) ? clip.edit.musicTrack : ''}
              onChange={(e) => set({ musicTrack: e.target.value || null })}
              className="mt-2 w-full rounded-lg border border-surface-600 bg-surface-850 px-3 py-2 text-xs text-zinc-200 focus:border-white/25 focus:outline-none"
            >
              <option value="">Pick automatically ({pickMusicTrack(musicTracks.map((t) => t.name), clip.id, null)})</option>
              {musicTracks.map((t) => (
                <option key={t.name} value={t.name}>{t.name}</option>
              ))}
            </select>
          )}
          {(clip.edit.music || clip.edit.soundEffects) && (
            <p className="mt-1.5 text-[10px] leading-relaxed text-zinc-600">
              Music loops under the clip and ducks while someone speaks. The preview plays both at
              estimated levels; the export measures and mixes them exactly.
            </p>
          )}
        </Section>

        {!wholeVideo && (
        <Section icon={ImagePlus} title="B-roll" tab="more">
          {clip.broll.length === 0 ? (
            <p className="text-xs leading-relaxed text-zinc-500">
              No image inserts for this clip. Enable “AI B-roll images” when generating clips to
              get keyword-triggered visuals.
            </p>
          ) : (
            <div className="space-y-2">
              {clip.broll.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center gap-3 rounded-xl border border-surface-600 p-2.5 transition ${
                    item.enabled ? '' : 'opacity-50'
                  }`}
                >
                  {item.imagePath && (
                    <img
                      src={window.cutawan.mediaUrl(item.imagePath)}
                      alt={item.trigger}
                      className="h-12 w-16 shrink-0 rounded-lg bg-black object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">“{item.trigger}”</div>
                    <div className="mt-0.5 text-[11px] tabular-nums text-zinc-500">
                      {formatTimecode(item.start - clip.edit.start)} ·{' '}
                      {(item.end - item.start).toFixed(1)}s
                    </div>
                    <div className="mt-1.5 flex gap-1">
                      {(
                        [
                          { value: 'fullscreen', label: 'Full' },
                          { value: 'overlay', label: 'Overlay' }
                        ] as Array<{ value: BrollMode; label: string }>
                      ).map((m) => (
                        <button
                          key={m.value}
                          onClick={() => updateBroll(item.id, { mode: m.value })}
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-medium transition ${
                            item.mode === m.value
                              ? 'border-white/30 bg-white/[0.07] text-zinc-200'
                              : 'border-surface-600 text-zinc-500 hover:bg-surface-800'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <button
                      onClick={() => updateBroll(item.id, { enabled: !item.enabled })}
                      title={item.enabled ? 'Disable this insert' : 'Enable this insert'}
                      className={`relative h-5 w-9 rounded-full transition ${
                        item.enabled ? 'bg-zinc-100' : 'bg-surface-600'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${
                          item.enabled ? 'left-[18px] bg-zinc-900' : 'left-0.5 bg-white'
                        }`}
                      />
                    </button>
                    <button
                      onClick={() => removeBroll(item.id)}
                      title="Remove this insert"
                      className="rounded-md p-1 text-zinc-600 transition hover:bg-surface-700 hover:text-red-400"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
        )}

        <Section
          icon={Quote}
          title="Transcript"
          tab="more"
          action={project.transcript ? (
            <button
              type="button"
              onClick={() => void copyTranscript()}
              title="Copy the transcript for this clip"
              className="ml-auto inline-flex items-center gap-1 rounded-md border border-surface-600 px-2 py-1 text-[10px] font-medium normal-case tracking-normal text-zinc-300 transition hover:bg-surface-800"
            >
              {transcriptCopyStatus === 'copied' ? <Check size={12} className="text-emerald-400" /> : <Copy size={12} />}
              {transcriptCopyStatus === 'copied' ? 'Copied' : transcriptCopyStatus === 'error' ? 'Copy failed' : 'Copy clip transcript'}
            </button>
          ) : null}
        >
          {project.transcript ? (
            <TranscriptEditor
              transcript={project.transcript}
              clipStart={clip.edit.start}
              clipEnd={clip.edit.end}
              cuts={clip.edit.cuts}
              onCut={(range) => {
                const next = { ...clip, edit: cutRange(clip.edit, range) }
                if (keepsPlayback(next, project.transcript)) void updateClip(next)
              }}
              onTrim={(start, end) => {
                const next = { ...clip, edit: { ...clip.edit, start: Math.max(windowStart, start), end: Math.min(windowEnd, end) } }
                if (keepsPlayback(next, project.transcript)) void updateClip(next)
              }}
            />
          ) : (
            <p className="text-xs leading-relaxed text-zinc-500">No transcript available.</p>
          )}
        </Section>

        {!wholeVideo && (
          <Section icon={GalleryVerticalEnd} title="Hashtags" tab="more">
            <div className="flex flex-wrap gap-1.5">
              {clip.hashtags.map((h) => (
                <span
                  key={h}
                  className="select-text rounded-full border border-white/[0.06] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300"
                >
                  #{h}
                </span>
              ))}
            </div>
          </Section>
        )}

        <ShareSection clip={clip} />
        </>)}

        </div>
        </TabContext.Provider>

        <div className="shrink-0 border-t border-white/[0.06] bg-surface-900/90 p-4 backdrop-blur-xl">
          <SizeTargetControls compact />
          <div className="flex">
            <ExportButton
              status={entry?.status}
              progress={entry?.progress ?? 0}
              outputPath={entry?.outputPath}
              error={entry?.error}
              bytes={entry?.bytes}
              downscaled={entry?.downscaled}
              check={entry?.check}
              captionNotice={entry?.captionNotice}
              onExport={() => void exportClip(clip.id)}
              onCancel={() => void cancelExport(clip.id)}
            />
          </div>
          {entry?.status === 'done' && entry.downscaled && !capExceeded && (
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
              Scaled the frame down so the file would fit
              {entry.sizeTargetBytes ? ` under ${formatBytes(entry.sizeTargetBytes)}` : ''}.
            </p>
          )}
          {entry?.status === 'done' && entry.overBudget && !capExceeded && (
            <p className="mt-2 text-[11px] leading-relaxed text-amber-400">
              This edit is long for the size cap — the picture may look soft. A shorter trim would
              hold up better.
            </p>
          )}
          {capExceeded && (
            <p className="mt-2 text-[11px] leading-relaxed text-amber-400">
              This export is over your size limit
              {entry.sizeTargetBytes ? ` (${formatBytes(entry.sizeTargetBytes)})` : ''}. Shorten the
              clip or raise the cap.
            </p>
          )}
          {entry?.status === 'done' && entry.captionNotice && (
            <p data-testid="export-caption-notice" className="mt-2 text-[11px] leading-relaxed text-amber-400">
              {entry.captionNotice}
            </p>
          )}
          {entry?.status === 'done' && entry.check?.findings.some(f => !f.repaired) && (
            <ul data-testid="export-check-issues" className="mt-2 space-y-0.5 text-[11px] leading-relaxed text-amber-400">
              {entry.check.findings.filter(f => !f.repaired).map((f, i) => <li key={i}>{f.message}</li>)}
            </ul>
          )}
          {entry?.status === 'error' && entry.error && (
            <p className="mt-2 text-[11px] leading-relaxed text-red-400">{entry.error}</p>
          )}
          <EditExportMenu clipId={clip.id} />
        </div>
      </aside>
    </div>
  )
}

/**
 * Post-to-social helpers. Direct in-app posting to TikTok needs an audited
 * TikTok developer app (unaudited clients are forced to private-only posts),
 * so the local-first flow is: generate the caption here, copy it, and hand
 * off to TikTok Studio's upload page with the exported file.
 */
function ShareSection({ clip }: { clip: Clip }): React.JSX.Element {
  const updateClip = useStore((s) => s.updateClip)
  const updateClipLocal = useStore((s) => s.updateClipLocal)
  const generateCaption = useStore((s) => s.generateCaption)
  const busy = useStore((s) => s.captionBusy[clip.id] ?? false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const generate = async (): Promise<void> => {
    setError(null)
    try {
      await generateCaption(clip.id)
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') : String(err))
    }
  }

  const copy = async (): Promise<void> => {
    if (!clip.caption) return
    await navigator.clipboard.writeText(clip.caption)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <Section icon={Share2} title="Share" tab="more">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-[11px] text-zinc-500">Post caption (AI)</span>
        <button
          onClick={() => void generate()}
          disabled={busy}
          className="flex items-center gap-1 rounded-md border border-surface-600 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:bg-surface-800 disabled:opacity-60"
        >
          {busy ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
          {busy ? 'Writing…' : clip.caption ? 'Regenerate' : 'Generate caption'}
        </button>
      </div>
      <textarea
        value={clip.caption ?? ''}
        onChange={(e) => updateClipLocal({ ...clip, caption: e.target.value })}
        onBlur={() => void updateClip(clip)}
        placeholder="Generate a scroll-stopping caption for TikTok / Reels / Shorts, or write your own."
        rows={3}
        className="w-full resize-none rounded-lg border border-surface-600 bg-surface-850 px-3 py-2 text-xs leading-relaxed text-zinc-200 placeholder:text-zinc-600 focus:border-white/25 focus:outline-none"
      />
      {error && <p className="mt-1.5 text-[11px] leading-relaxed text-red-400">{error}</p>}
      <div className="mt-2 flex gap-1.5">
        <button
          onClick={() => void copy()}
          disabled={!clip.caption}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-surface-600 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-surface-800 disabled:opacity-40"
        >
          {copied ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
          {copied ? 'Copied' : 'Copy caption'}
        </button>
        <a
          href="https://www.tiktok.com/tiktokstudio/upload"
          target="_blank"
          rel="noreferrer"
          className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-surface-600 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-surface-800"
        >
          <ExternalLink size={13} />
          Open TikTok upload
        </a>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
        Export the clip, then drop the file into TikTok Studio and paste the caption. TikTok
        only allows fully public in-app posting for audited web services, so this hand-off is
        the reliable local route.
      </p>
    </Section>
  )
}

const ADVANCED_KEY = 'cutawan.editor.advanced'

/** The essentials are the default; the choice is remembered. */
function readAdvanced(): boolean {
  try { return localStorage.getItem(ADVANCED_KEY) === '1' } catch { return false }
}

/** The editor panel shows one tab at a time instead of one long scroll. */
type EditorTab = 'clip' | 'captions' | 'voice' | 'more'
const EDITOR_TABS: Array<{ id: EditorTab; label: string; icon: React.ElementType }> = [
  { id: 'clip', label: 'Clip', icon: Scissors },
  { id: 'captions', label: 'Captions', icon: Captions },
  { id: 'voice', label: 'Voice', icon: Mic2 },
  { id: 'more', label: 'More', icon: Sparkles }
]
const TabContext = createContext<EditorTab>('clip')

/**
 * The content of one editor tab. It is built the first time the tab is opened
 * and then kept (hidden), so switching back is instant and a running task in
 * it, such as a dub, is not interrupted.
 */
function TabPane({ tab, children }: { tab: EditorTab; children: React.ReactNode }): React.JSX.Element {
  const active = useContext(TabContext) === tab
  const [built, setBuilt] = useState(active)
  if (active && !built) setBuilt(true)
  return <div hidden={!active} className="flex flex-col gap-5">{active || built ? children : null}</div>
}

/** A block of the editor panel, shown while its tab is active. */
function Section({
  icon: Icon,
  title,
  tab,
  action,
  children
}: {
  icon: React.ElementType
  title: string
  tab: EditorTab
  action?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <TabPane tab={tab}>
      <section>
        <h3 className="mb-3 flex items-center gap-2 font-display text-[13px] text-zinc-200">
          <Icon size={14} className="text-zinc-500" />
          {title}
          {action}
        </h3>
        {children}
      </section>
    </TabPane>
  )
}

function Toggle({
  label,
  checked,
  disabled = false,
  testId,
  onChange
}: {
  label: string
  checked: boolean
  disabled?: boolean
  testId?: string
  onChange: (v: boolean) => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex w-full items-center justify-between gap-3 rounded-lg border border-surface-600 px-3 py-2.5 text-left text-xs font-medium transition ${
        disabled
          ? 'cursor-not-allowed text-zinc-600 opacity-60'
          : 'text-zinc-300 hover:bg-surface-800'
      }`}
    >
      {label}
      <span
        className={`relative h-5 w-9 shrink-0 rounded-full transition ${checked ? 'bg-zinc-100' : 'bg-surface-600'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full transition-all ${checked ? 'left-[18px] bg-zinc-900' : 'left-0.5 bg-white'}`}
        />
      </span>
    </button>
  )
}

function MaskSlider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  onCommit
}: {
  label: string
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  onCommit: () => void
}): React.JSX.Element {
  const display = step < 1 ? `${Math.round(value * 100)}%` : `${Math.round(value)} px`
  return (
    <label className="block">
      <span className="mb-1 flex justify-between text-[11px] text-zinc-500">
        <span>{label}</span><span>{display}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.max(min, Math.min(max, value))}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onCommit}
        onBlur={onCommit}
        className="w-full"
      />
    </label>
  )
}

const CAPTION_LANGUAGES = ['English', 'Spanish', 'Portuguese', 'French', 'German', 'Italian', 'Japanese', 'Korean', 'Chinese', 'Russian', 'Arabic', 'Hindi']

/** Translate the burned-in captions into any language (uses the configured AI provider). */
function CaptionTranslateControls({ clip }: { clip: Clip }): React.JSX.Element {
  const translateCaptions = useStore((s) => s.translateCaptions)
  const transcribeGameDialogue = useStore((s) => s.transcribeGameDialogue)
  const busy = useStore((s) => s.translateBusy[clip.id] ?? false)
  const [language, setLanguage] = useState(clip.captionTranslation?.language ?? 'English')
  const [custom, setCustom] = useState('')
  const [error, setError] = useState<string | null>(null)
  const target = language === '__other' ? custom.trim() : language
  const project = useStore((s) => s.project)
  // Lines the current settings show that the saved translation does not cover.
  let untranslated = 0
  if (clip.captionTranslation && project?.transcript) {
    const done = new Set(clip.captionTranslation.segments.map((x) => x.id))
    untranslated = captionLines(project.transcript, { hideStreamer: clip.edit.captionHideStreamer, gameTranscript: clip.gameTranscript }).segments
      .filter((x) => x.end >= clip.edit.start && x.start <= clip.edit.end && x.text.trim().length > 0 && !done.has(x.id)).length
  }

  const run = async (value: string | null): Promise<void> => {
    setError(null)
    try {
      await translateCaptions(clip.id, value)
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') : String(err))
    }
  }

  const runGame = async (clear: boolean): Promise<void> => {
    setError(null)
    // A new transcript replaces the lines a translation was made from, so
    // redo it in the language already chosen instead of dropping back to English.
    const previous = clip.captionTranslation?.language
    try {
      await transcribeGameDialogue(clip.id, clear)
      if (previous && !clear) await translateCaptions(clip.id, previous)
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') : String(err))
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-surface-700 bg-surface-850/60 p-3">
      <p className="text-xs font-medium text-zinc-200">Game dialogue (English)</p>
      <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
        The project transcript is made in Spanish, so it can miss the game's English lines. This transcribes just this clip in English and uses it for captions. Do this before translating.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void runGame(false)}
          disabled={busy}
          className="flex items-center gap-2 rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 transition hover:bg-surface-800 disabled:opacity-50"
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {clip.gameTranscript ? 'Transcribe again' : 'Transcribe game dialogue'}
        </button>
        {clip.gameTranscript && (
          <button
            type="button"
            onClick={() => void runGame(true)}
            disabled={busy}
            className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-400 transition hover:bg-surface-800 disabled:opacity-50"
          >
            Use project transcript
          </button>
        )}
      </div>
      <div className="mt-3 border-t border-surface-700 pt-3" />
      <p className="text-xs font-medium text-zinc-200">Translate captions</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <select
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="rounded-lg border border-surface-600 bg-surface-850 px-2 py-2 text-xs text-zinc-200 focus:border-white/25 focus:outline-none"
        >
          {CAPTION_LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
          <option value="__other">Other…</option>
        </select>
        {language === '__other' && (
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="Language"
            className="w-28 rounded-lg border border-surface-600 bg-surface-850 px-2 py-2 text-xs text-zinc-200 focus:border-white/25 focus:outline-none"
          />
        )}
        <button
          type="button"
          onClick={() => void run(target)}
          disabled={busy || !target}
          className="flex items-center gap-2 rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 transition hover:bg-surface-800 disabled:opacity-50"
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {clip.captionTranslation ? 'Translate again' : 'Translate'}
        </button>
        {clip.captionTranslation && (
          <button
            type="button"
            onClick={() => void run(null)}
            disabled={busy}
            className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-400 transition hover:bg-surface-800 disabled:opacity-50"
          >
            Show original
          </button>
        )}
      </div>
      {!clip.captionTranslation && (
        <p className="mt-2 text-[11px] text-zinc-500">Captions are showing the original text. Pick a language and press Translate.</p>
      )}
      {clip.captionTranslation && (
        <p className="mt-2 text-[11px] text-zinc-500">{`Showing captions in ${clip.captionTranslation.language}.`} Turn on "hide the streamer" before translating to skip those lines.</p>
      )}
      {untranslated > 0 && (
        <p className="mt-2 text-[11px] text-amber-400">{untranslated} caption line{untranslated === 1 ? '' : 's'} not translated yet (the hide setting, transcript or trim changed). Press Translate again.</p>
      )}
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </div>
  )
}

const WATERMARK_CORNERS: Array<{ value: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'; label: string }> = [
  { value: 'top-left', label: 'Top left' },
  { value: 'top-right', label: 'Top right' },
  { value: 'bottom-left', label: 'Bottom left' },
  { value: 'bottom-right', label: 'Bottom right' }
]

/**
 * Your logo burned into every export. This is the same setting as
 * Settings → Branding, so a change here applies to all clips.
 */
function MyWatermarkControls(): React.JSX.Element {
  const branding = useStore((s) => s.settings?.branding)
  const saveSettings = useStore((s) => s.saveSettings)
  const selectBrandingLogo = useStore((s) => s.selectBrandingLogo)
  const [error, setError] = useState<string | null>(null)

  const chooseLogo = async (): Promise<void> => {
    setError(null)
    try {
      await selectBrandingLogo()
      // Picking a logo is a clear request to use it.
      if (useStore.getState().settings?.branding.imagePath) await saveSettings({ branding: { enabled: true } })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <>
      <div className="flex items-center gap-3">
        {branding?.imagePath ? (
          <img
            src={window.cutawan.mediaUrl(branding.imagePath)}
            alt="Your watermark"
            className="h-12 w-12 shrink-0 rounded-lg border border-surface-600 bg-black/40 object-contain p-1"
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-surface-600 text-zinc-600">
            <ImagePlus size={16} />
          </div>
        )}
        <button
          type="button"
          onClick={() => void chooseLogo()}
          className="flex-1 rounded-lg border border-surface-600 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-surface-800"
        >
          {branding?.imagePath ? 'Replace logo image…' : 'Choose your logo image…'}
        </button>
      </div>
      {branding?.imagePath && (
        <>
          <div className="mt-3" />
          <Toggle
            label="Show my watermark on this video"
            checked={branding.enabled}
            onChange={(enabled) => void saveSettings({ branding: { enabled } })}
          />
          {branding.enabled && (
            <>
              <div className="mt-3 grid grid-cols-2 gap-1.5">
                {WATERMARK_CORNERS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => void saveSettings({ branding: { position: c.value } })}
                    className={`rounded-lg border px-2 py-2 text-xs transition ${
                      branding.position === c.value
                        ? 'border-white/30 bg-white/[0.07] text-zinc-100'
                        : 'border-surface-600 text-zinc-400 hover:bg-surface-800'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                  <span>Size</span>
                  <span>{Math.round(branding.scale * 100)}% of the width</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={40}
                  value={Math.round(branding.scale * 100)}
                  onChange={(e) => void saveSettings({ branding: { scale: Number(e.target.value) / 100 } })}
                  className="w-full"
                />
              </div>
              <div className="mt-3">
                <div className="mb-1 flex justify-between text-[11px] text-zinc-500">
                  <span>Opacity</span>
                  <span>{Math.round(branding.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
                  value={Math.round(branding.opacity * 100)}
                  onChange={(e) => void saveSettings({ branding: { opacity: Number(e.target.value) / 100 } })}
                  className="w-full"
                />
              </div>
            </>
          )}
        </>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-zinc-500">
        Applies to every clip you export and shows in the preview. Same setting as Settings → Branding.
      </p>
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </>
  )
}

/** Make the captions follow the user's own recording instead of the original speech. */
function VoiceoverCaptionControls({ clip }: { clip: Clip }): React.JSX.Element {
  const transcribeVoiceover = useStore((s) => s.transcribeVoiceover)
  const updateClip = useStore((s) => s.updateClip)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = clip.voiceoverCaptions?.path === clip.edit.voiceoverPath

  const run = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await transcribeVoiceover(clip.id)
      const current = useStore.getState().project?.clips.find((c) => c.id === clip.id)
      if (current?.voiceoverCaptions?.path === current?.edit.voiceoverPath) {
        // Using the recording for captions is the reason for transcribing it.
        await updateClip({ ...current!, edit: userClipEdit(current!.edit, { captionsFromVoiceover: true, captionsEnabled: true }) })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '') : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 rounded-lg border border-surface-700 bg-surface-850/60 p-3">
      <p className="text-xs font-medium text-zinc-200">Captions that follow my recording</p>
      <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
        Transcribes your recording (language detected automatically) so the captions appear exactly when you say each word, including the start offset below.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="flex items-center gap-2 rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 transition hover:bg-surface-800 disabled:opacity-50"
        >
          {busy && <Loader2 size={14} className="animate-spin" />}
          {ready ? 'Transcribe again' : 'Make captions from my recording'}
        </button>
      </div>
      {ready && (
        <div className="mt-3">
          <Toggle
            label="Use my recording for the captions"
            checked={clip.edit.captionsFromVoiceover ?? false}
            onChange={(value) => void updateClip({ ...clip, edit: userClipEdit(clip.edit, { captionsFromVoiceover: value, ...(value ? { captionsEnabled: true } : {}) }) })}
          />
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-500">
            While this is on, the "hide the streamer" and translation options don't apply: the captions are exactly what you said.
          </p>
        </div>
      )}
      {error && <p className="mt-2 text-[11px] text-red-400">{error}</p>}
    </div>
  )
}
