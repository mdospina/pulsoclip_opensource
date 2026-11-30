import type { YouTubeVideo } from './types'
import { STOPWORDS, viralScore } from './youtubeViral'

/**
 * Emerging channels and trending niches, computed from videos the YouTube search already returned.
 * Pure, so it can be tested without YouTube.
 */

const clamp = (n: number): number => Math.max(0, Math.min(1, n))

/** Spanish names of YouTube's video categories, for labelling where a trend comes from. */
export const CATEGORY_LABELS: Record<string, string> = {
  '1': 'Cine y animación', '2': 'Autos', '10': 'Música', '15': 'Mascotas', '17': 'Deportes', '19': 'Viajes',
  '20': 'Videojuegos', '22': 'Personas y blogs', '23': 'Comedia', '24': 'Entretenimiento', '25': 'Noticias',
  '26': 'Estilo', '27': 'Educación', '28': 'Ciencia y tecnología'
}

const median = (values: number[]): number => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export interface EmergingChannel {
  channelId: string
  channel: string
  subscribers: number
  /** When the channel was created, null when unknown. */
  createdAt: string | null
  /** Channel age in days, null when unknown. */
  ageDays: number | null
  /** Its videos in the results, best first. */
  videos: YouTubeVideo[]
  best: YouTubeVideo
  totalViews: number
  /** Typical growth speed of its videos in the window. */
  medianViewsPerHour: number
  /** Views its videos got per subscriber: how far it went beyond its own audience. */
  viewsPerSubscriber: number
  /** 0-100: how strongly this small channel is taking off right now. */
  score: number
}

export interface EmergingOptions {
  /** Largest audience that still counts as small. */
  maxSubscribers: number
  /** Channels under this size are ignored (a handful of views from family and friends is not a trend). */
  minSubscribers?: number
  now?: number
}

/**
 * The small channels that are growing fastest right now, from a set of recent videos. Three signals, as in
 * the video score, plus two small ones: more than one video doing well (it is the channel, not one lucky
 * upload) and a young channel (a new account that is already taking off). Channels whose size is hidden are
 * left out because "small" cannot be checked.
 */
export function rankEmergingChannels(videos: readonly YouTubeVideo[], options: EmergingOptions): EmergingChannel[] {
  const now = options.now ?? Date.now()
  const min = options.minSubscribers ?? 100
  const byChannel = new Map<string, YouTubeVideo[]>()
  for (const video of videos) {
    if (!video.channelId || video.subscribers === null) continue
    if (video.subscribers < min || video.subscribers > options.maxSubscribers) continue
    byChannel.set(video.channelId, [...(byChannel.get(video.channelId) ?? []), video])
  }
  const channels: EmergingChannel[] = []
  for (const [channelId, list] of byChannel) {
    const sorted = [...list].sort((a, b) => viralScore(b) - viralScore(a))
    const best = sorted[0]
    const subscribers = best.subscribers as number
    const totalViews = list.reduce((sum, v) => sum + v.views, 0)
    const medianViewsPerHour = median(list.map(v => v.viewsPerHour))
    const created = best.channelCreatedAt ? Date.parse(best.channelCreatedAt) : NaN
    const ageDays = Number.isFinite(created) ? Math.max(0, Math.round((now - created) / 86_400_000)) : null
    const speed = clamp(Math.log10(1 + medianViewsPerHour) / 4)
    const outlier = clamp(Math.log10(1 + totalViews / Math.max(1000, subscribers)) / 2)
    const consistency = clamp(list.length / 3)
    const newness = ageDays === null ? 0 : clamp(1 - ageDays / 730)
    channels.push({
      channelId, channel: best.channel, subscribers, createdAt: best.channelCreatedAt ?? null, ageDays,
      videos: sorted, best, totalViews, medianViewsPerHour: Math.round(medianViewsPerHour),
      viewsPerSubscriber: totalViews / Math.max(1, subscribers),
      score: Math.round(100 * (0.4 * speed + 0.35 * outlier + 0.15 * consistency + 0.1 * newness))
    })
  }
  return channels.sort((a, b) => b.score - a.score || b.totalViews - a.totalViews)
}

export interface TrendingNiche {
  /** The topic, as people tag it ("gta 6", "mundial 2026"). Use it as the search term. */
  term: string
  videos: number
  /** Different channels behind it: a trend several channels share is real, one channel's own thing is not. */
  channels: number
  views: number
  medianViewsPerHour: number
  /** How many of those channels are small (up to 100 mil suscriptores): room for newcomers. */
  smallChannels: number
  /** What ranks the niches: how fast it grows times how wide it is. */
  heat: number
  categories: string[]
  sample: { id: string; title: string; thumbnail: string }
}

const GENERIC_TAGS = new Set([
  'video', 'videos', 'shorts', 'short', 'youtube', 'viral', 'trending', 'tendencia', 'tendencias', 'oficial', 'official',
  'español', 'spanish', 'english', 'new', 'nuevo', 'nueva', 'full', 'hd', '4k', 'live', 'vivo', 'directo', 'subscribe', 'suscribete'
])

function topicsOf(video: YouTubeVideo): string[] {
  const raw = (video.tags ?? []).slice(0, 12).map(t => t.toLowerCase().replace(/\s+/g, ' ').trim())
  const fromTags = raw.filter(t => t.length >= 3 && t.length <= 32 && !GENERIC_TAGS.has(t) && !/^[\d\s.]+$/.test(t))
  if (fromTags.length) return [...new Set(fromTags)]
  // No tags: the words of the title that carry meaning.
  return [...new Set(video.title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 5 && !STOPWORDS.has(w) && !GENERIC_TAGS.has(w) && !/^\d+$/.test(w)))]
}

type Candidate = TrendingNiche & { ids: Set<string> }

/**
 * The topics that several different channels are riding at once, from the "most popular" videos of a country.
 * Ranked by how fast their videos grow and how many channels share them. Overlapping topics ("gta 6" and
 * "gta 6 trailer") are merged into the stronger one.
 */
export function trendingNiches(videos: readonly YouTubeVideo[], limit = 15): TrendingNiche[] {
  const byTopic = new Map<string, YouTubeVideo[]>()
  for (const video of videos) for (const topic of topicsOf(video)) byTopic.set(topic, [...(byTopic.get(topic) ?? []), video])
  const candidates: Candidate[] = []
  for (const [term, list] of byTopic) {
    const channelIds = new Set(list.map(v => v.channelId || v.channel))
    if (list.length < 2 || channelIds.size < 2) continue
    const speed = median(list.map(v => v.viewsPerHour))
    const categories = [...new Set(list.map(v => (v.categoryId ? CATEGORY_LABELS[v.categoryId] : undefined)).filter((c): c is string => Boolean(c)))]
    const top = [...list].sort((a, b) => b.viewsPerHour - a.viewsPerHour)[0]
    candidates.push({
      term, videos: list.length, channels: channelIds.size, views: list.reduce((sum, v) => sum + v.views, 0),
      medianViewsPerHour: Math.round(speed),
      smallChannels: new Set(list.filter(v => v.subscribers !== null && v.subscribers <= 100_000).map(v => v.channelId || v.channel)).size,
      heat: Math.round(speed * Math.sqrt(channelIds.size)), categories: categories.slice(0, 2),
      sample: { id: top.id, title: top.title, thumbnail: top.thumbnail }, ids: new Set(list.map(v => v.id))
    })
  }
  candidates.sort((a, b) => b.heat - a.heat || b.channels - a.channels)
  const kept: Candidate[] = []
  for (const candidate of candidates) {
    if (kept.length >= limit) break
    const overlapping = kept.some(other => {
      const shared = [...candidate.ids].filter(id => other.ids.has(id)).length
      return shared / Math.min(candidate.ids.size, other.ids.size) >= 0.7
    })
    if (!overlapping) kept.push(candidate)
  }
  return kept.map(({ ids, ...niche }) => { void ids; return niche })
}
