import type { YouTubeVideo } from './types'

/**
 * Viral-niche finder helpers: a 0–100 "viral" score, the filters and sorts the
 * search panel offers, and what the results say about the niche (the words and
 * channels that keep coming up). Pure so it can be tested without YouTube.
 */

const clamp = (n: number): number => Math.max(0, Math.min(1, n))

/**
 * How viral a video is, 0–100. Three signals, because none alone is honest:
 *  - speed: views per hour since upload (30k/h or more is the ceiling);
 *  - outlier: views against the channel's size, so a small channel that beat
 *    its audience counts for more than a giant one doing its usual numbers
 *    (unknown sizes are scored as neutral rather than punished);
 *  - interaction: likes and comments per view.
 */
export function viralScore(video: Pick<YouTubeVideo, 'views' | 'viewsPerHour' | 'subscribers' | 'engagement'>): number {
  const speed = clamp(Math.log10(1 + Math.max(0, video.viewsPerHour)) / 4.5)
  const outlier = video.subscribers === null
    ? 0.3
    : clamp(Math.log10(1 + video.views / Math.max(1000, video.subscribers)) / 2)
  const interaction = clamp((video.engagement ?? 0) / 0.08)
  return Math.round(100 * (0.4 * speed + 0.4 * outlier + 0.2 * interaction))
}

export type ViralLabel = 'viral' | 'rising' | null

export function viralLabel(score: number): ViralLabel {
  return score >= 70 ? 'viral' : score >= 50 ? 'rising' : null
}

export type SortKey = 'viral' | 'views' | 'speed' | 'engagement' | 'outlier' | 'date'
export type FormatFilter = 'all' | 'short' | 'long'

export interface ResultFilters {
  format: FormatFilter
  /** Hide videos under this many views (0 = no limit). */
  minViews: number
  /** Keep only channels up to this size; 0 = any. Videos of hidden sizes are dropped when set. */
  maxSubscribers: number
  /** Keep only videos with at least this viral score. */
  minScore: number
  onlyReusable: boolean
  sort: SortKey
}

export const DEFAULT_FILTERS: ResultFilters = {
  format: 'all', minViews: 0, maxSubscribers: 0, minScore: 0, onlyReusable: false, sort: 'viral'
}

/** Views per subscriber: how far a video went beyond its channel's audience. */
export function outlierRatio(video: Pick<YouTubeVideo, 'views' | 'subscribers'>): number {
  return video.subscribers ? video.views / video.subscribers : 0
}

const SORTS: Record<SortKey, (a: YouTubeVideo, b: YouTubeVideo) => number> = {
  viral: (a, b) => viralScore(b) - viralScore(a),
  views: (a, b) => b.views - a.views,
  speed: (a, b) => b.viewsPerHour - a.viewsPerHour,
  engagement: (a, b) => (b.engagement ?? -1) - (a.engagement ?? -1),
  outlier: (a, b) => outlierRatio(b) - outlierRatio(a),
  date: (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
}

/** The filtered, sorted copy of `videos`; the input is not modified. */
export function filterVideos(videos: readonly YouTubeVideo[], filters: ResultFilters): YouTubeVideo[] {
  return videos
    .filter(v =>
      (filters.format === 'all' || (filters.format === 'short') === v.isShort) &&
      v.views >= filters.minViews &&
      (!filters.maxSubscribers || (v.subscribers !== null && v.subscribers <= filters.maxSubscribers)) &&
      (!filters.minScore || viralScore(v) >= filters.minScore) &&
      (!filters.onlyReusable || v.reusable))
    .sort(SORTS[filters.sort])
}

export const STOPWORDS = new Set((
  'para como esto esta este estos estas pero porque cuando donde desde hasta entre sobre todo todos todas toda tiene tienen ' +
  'hace hacer hay solo cada mas muy ser son fue era una unos unas del los las que con por sin nos les ' +
  'the and for with this that from your you are was were will what when how why not but have has had its into out all new ' +
  'video videos oficial official full parte part episodio capitulo vs shorts short'
).split(/\s+/))

/**
 * The words that recur across the titles of a niche, with how many videos use
 * each. Words from the search itself are left out: they are the niche, not what
 * differentiates inside it.
 */
export function nicheKeywords(videos: readonly YouTubeVideo[], searched: string, limit = 12): { word: string; count: number }[] {
  const skip = new Set(searched.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))
  const counts = new Map<string, number>()
  for (const video of videos) {
    const words = new Set(video.title.toLowerCase().split(/[^\p{L}\p{N}]+/u)
      .filter(w => w.length >= 4 && !STOPWORDS.has(w) && !skip.has(w) && !/^\d+$/.test(w)))
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  return [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }))
}

export interface ChannelSummary {
  channel: string
  channelId: string
  videos: number
  views: number
  subscribers: number | null
}

/** The channels with the most videos in the results, ties broken by total views. */
export function topChannels(videos: readonly YouTubeVideo[], limit = 5): ChannelSummary[] {
  const byChannel = new Map<string, ChannelSummary>()
  for (const v of videos) {
    const key = v.channelId || v.channel
    const row = byChannel.get(key) ?? { channel: v.channel, channelId: v.channelId, videos: 0, views: 0, subscribers: v.subscribers }
    row.videos += 1
    row.views += v.views
    byChannel.set(key, row)
  }
  return [...byChannel.values()].sort((a, b) => b.videos - a.videos || b.views - a.views).slice(0, limit)
}

/** Ready-made niches. `query` uses YouTube's `|` for "any of these". */
export const NICHES: { label: string; query: string }[] = [
  { label: 'GTA 6', query: 'GTA 6|GTA VI|Rockstar Games' },
  { label: 'Gaming', query: 'gameplay|videojuegos|gaming' },
  { label: 'Noticias gaming', query: 'noticias videojuegos|filtración|tráiler' },
  { label: 'Tecnología e IA', query: 'inteligencia artificial|ChatGPT|nueva tecnología' },
  { label: 'Fútbol', query: 'fútbol|goles|resumen partido' },
  { label: 'Finanzas', query: 'finanzas personales|inversión|bitcoin' },
  { label: 'Podcasts', query: 'podcast|entrevista|conversación' },
  { label: 'Cine y series', query: 'tráiler|película|serie estreno' },
  { label: 'Música', query: 'música nueva|estreno|videoclip' }
]
