import type { YouTubeDiscoverOptions, YouTubeVideo } from '@shared/types'

interface Item {
  id?: string | { videoId?: string }
  snippet?: {
    title?: string
    channelId?: string
    channelTitle?: string
    publishedAt?: string
    description?: string
    liveBroadcastContent?: string
    thumbnails?: Record<string, { url?: string } | undefined>
    tags?: string[]
    categoryId?: string
    defaultLanguage?: string
    defaultAudioLanguage?: string
  }
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }
  contentDetails?: { duration?: string }
  status?: { license?: string }
}

interface ChannelItem {
  id?: string
  snippet?: { publishedAt?: string }
  statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean; videoCount?: string }
}

/** The categories whose "most popular" charts show what is rising right now (1 unit of quota each). */
export const TRENDING_CATEGORIES = ['20', '24', '28', '25', '17', '10', '1', '22', '23', '27']

/**
 * Countries whose charts are read for a worldwide view of what is rising. YouTube has no "global" chart, so
 * the biggest Spanish-, Portuguese- and English-speaking audiences plus the largest markets stand in for it.
 */
export const TRENDING_REGIONS = ['US', 'MX', 'BR', 'ES', 'CO', 'AR', 'GB', 'IN', 'ID', 'DE']

/** YouTube's id lists are limited to 50 per request. */
const chunks = <T>(values: T[], size = 50): T[][] => Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size))

/** ISO 8601 duration ("PT1H2M3S") in seconds. */
export function parseIsoDuration(value: string | undefined): number {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value ?? '')
  if (!match) return 0
  const [, d, h, m, s] = match
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)
}

const PERIOD_DAYS: Record<NonNullable<YouTubeDiscoverOptions['period']>, number> = { day: 1, week: 7, month: 30 }

/** Best thumbnail YouTube offers, falling back to the id-based default that always exists. */
function thumbnailOf(id: string, item: Item): string {
  const sizes = item.snippet?.thumbnails ?? {}
  return sizes.maxres?.url ?? sizes.standard?.url ?? sizes.high?.url ?? sizes.medium?.url ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
}

class QuotaError extends Error {}

interface Api {
  list<T>(endpoint: string, parameters: Record<string, string>): Promise<{ items: T[]; next?: string }>
}

function createApi(key: string, request: typeof fetch): Api {
  return {
    async list<T>(endpoint: string, parameters: Record<string, string>) {
      const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint)
      url.search = new URLSearchParams({ ...parameters, key }).toString()
      const response = await request(url, { signal: AbortSignal.timeout(20000), redirect: 'error' })
      if (!response.ok) {
        const reason = await response.json().then(body => (body as { error?: { errors?: { reason?: string }[] } })?.error?.errors?.[0]?.reason).catch(() => '')
        if (reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') throw new QuotaError('Se agotó la cuota de YouTube Data API.')
        throw new Error('YouTube devolvió HTTP ' + response.status + '. Revisa la clave, los permisos y la cuota.')
      }
      const body = await response.json() as { items?: T[]; nextPageToken?: string }
      return { items: body.items ?? [], next: body.nextPageToken }
    }
  }
}

/** Turns raw videos into results, adding each channel's size and age (one cheap call per 50 channels). */
async function describeVideos(api: Api, items: Item[]): Promise<YouTubeVideo[]> {
  const valid = items.filter(item => typeof item.id === 'string' && /^[\w-]{11}$/.test(item.id) && item.snippet)
  // A big channel's view count means something different from a small one's.
  const channelIds = [...new Set(valid.flatMap(item => item.snippet?.channelId ? [item.snippet.channelId] : []))]
  const channelInfo = new Map<string, { subscribers: number | null; createdAt: string | null; videoCount: number | null }>()
  for (const ids of chunks(channelIds)) {
    const channels = await api.list<ChannelItem>('channels', { part: 'statistics,snippet', id: ids.join(',') }).then(r => r.items).catch(() => [])
    for (const channel of channels) {
      if (!channel.id) continue
      channelInfo.set(channel.id, {
        subscribers: channel.statistics?.hiddenSubscriberCount ? null : Number(channel.statistics?.subscriberCount ?? 0),
        createdAt: channel.snippet?.publishedAt ?? null,
        videoCount: channel.statistics?.videoCount === undefined ? null : Number(channel.statistics.videoCount)
      })
    }
  }
  const now = Date.now()
  return valid.map(item => {
    const id = item.id as string
    const views = Number(item.statistics?.viewCount ?? 0)
    const likes = item.statistics?.likeCount === undefined ? null : Number(item.statistics.likeCount)
    const comments = item.statistics?.commentCount === undefined ? null : Number(item.statistics.commentCount)
    const publishedAt = item.snippet?.publishedAt ?? ''
    const hours = Math.max(1, (now - Date.parse(publishedAt || String(now))) / 3600000)
    const durationSec = parseIsoDuration(item.contentDetails?.duration)
    const channelId = item.snippet?.channelId ?? ''
    const channel = channelInfo.get(channelId)
    return {
      id, title: item.snippet?.title ?? '', channel: item.snippet?.channelTitle ?? '', channelId, views, publishedAt,
      thumbnail: thumbnailOf(id, item), durationSec, likes, comments,
      subscribers: channel?.subscribers ?? null,
      viewsPerHour: Math.round(views / hours),
      engagement: likes !== null && views > 0 ? (likes + (comments ?? 0)) / views : null,
      isShort: durationSec > 0 && durationSec <= 180,
      live: item.snippet?.liveBroadcastContent === 'live',
      reusable: item.status?.license === 'creativeCommon',
      tags: item.snippet?.tags, categoryId: item.snippet?.categoryId,
      language: (item.snippet?.defaultAudioLanguage ?? item.snippet?.defaultLanguage)?.toLowerCase().split('-')[0],
      channelCreatedAt: channel?.createdAt ?? null, channelVideoCount: channel?.videoCount ?? null
    }
  })
}

const VIDEO_PARTS = 'snippet,statistics,contentDetails,status'

export async function discoverYouTube(
  key: string,
  term: string,
  region: string,
  options: YouTubeDiscoverOptions = {},
  request: typeof fetch = fetch
): Promise<YouTubeVideo[]> {
  if (!key) throw new Error('Guarda tu clave de YouTube Data API en Ajustes → General.')
  // An empty region means worldwide.
  if (region && !/^[A-Z]{2}$/.test(region)) throw new Error('Usa un código de país de dos letras.')
  const api = createApi(key, request)
  const q = term.trim().slice(0, 200)
  const period = PERIOD_DAYS[options.period ?? 'week']
  const pages = Math.min(3, Math.max(1, Math.floor(options.pages ?? 1)))
  const items: Item[] = []
  if (q) {
    const ids: string[] = []
    let token: string | undefined
    for (let page = 0; page < pages; page++) {
      const found = await api.list<Item>('search', {
        part: 'snippet', type: 'video', q, order: options.order === 'date' ? 'date' : 'viewCount', maxResults: '50', ...(region ? { regionCode: region } : {}),
        publishedAfter: new Date(Date.now() - period * 86400000).toISOString(),
        ...(options.duration && options.duration !== 'any' ? { videoDuration: options.duration } : {}),
        ...(options.language && /^[a-z]{2}$/.test(options.language) ? { relevanceLanguage: options.language } : {}),
        ...(token ? { pageToken: token } : {})
      })
      ids.push(...found.items.flatMap(row => typeof row.id === 'object' && row.id.videoId ? [row.id.videoId] : []))
      token = found.next
      if (!token) break
    }
    for (const group of chunks([...new Set(ids)])) items.push(...(await api.list<Item>('videos', { part: VIDEO_PARTS, id: group.join(',') })).items)
    if (!items.length) return []
  } else {
    // No topic: the most popular videos of the country, or of the main markets when searching worldwide.
    items.push(...await collectCharts(api, region ? [region] : TRENDING_REGIONS, [undefined]))
  }
  const videos = await describeVideos(api, items)
  return videos.sort((a, b) => options.order === 'date' ? Date.parse(b.publishedAt) - Date.parse(a.publishedAt) : b.views - a.views)
}

/**
 * The "most popular" charts of every region and category given (undefined = the general chart), merged and
 * de-duplicated. They are requested a few at a time: fast enough for a hundred requests, gentle enough not to
 * trip YouTube's rate limits. A chart a country does not have is skipped; if every chart fails the first error
 * is reported, and a spent quota is reported at once because every other request would fail the same way.
 */
async function collectCharts(api: Api, regions: string[], categories: (string | undefined)[]): Promise<Item[]> {
  const jobs = regions.flatMap(region => categories.map(category => () => api.list<Item>('videos', {
    part: VIDEO_PARTS, chart: 'mostPopular', regionCode: region, maxResults: '50', ...(category ? { videoCategoryId: category } : {})
  })))
  const seen = new Map<string, Item>()
  let firstError: unknown
  for (let i = 0; i < jobs.length; i += 8) {
    for (const result of await Promise.allSettled(jobs.slice(i, i + 8).map(job => job()))) {
      if (result.status === 'fulfilled') {
        for (const item of result.value.items) if (typeof item.id === 'string' && !seen.has(item.id)) seen.set(item.id, item)
      } else {
        if (result.reason instanceof QuotaError) throw result.reason
        firstError ??= result.reason
      }
    }
  }
  if (seen.size === 0 && firstError) throw firstError
  return [...seen.values()]
}

/**
 * What is rising right now: the "most popular" chart of each main category, worldwide (the main markets) or in
 * one country. Each chart costs one unit of quota (a topic search costs 100), so even the worldwide view, about
 * a hundred charts, is cheap enough to run every day.
 */
export async function discoverTrending(key: string, region = '', request: typeof fetch = fetch): Promise<YouTubeVideo[]> {
  if (!key) throw new Error('Guarda tu clave de YouTube Data API en Ajustes → General.')
  if (region && !/^[A-Z]{2}$/.test(region)) throw new Error('Usa un código de país de dos letras.')
  const api = createApi(key, request)
  const items = await collectCharts(api, region ? [region] : TRENDING_REGIONS, TRENDING_CATEGORIES)
  return (await describeVideos(api, items)).sort((a, b) => b.viewsPerHour - a.viewsPerHour)
}
