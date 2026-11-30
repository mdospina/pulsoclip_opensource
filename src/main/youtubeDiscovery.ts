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
  }
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }
  contentDetails?: { duration?: string }
  status?: { license?: string }
}

interface ChannelItem {
  id?: string
  statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean }
}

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

export async function discoverYouTube(
  key: string,
  term: string,
  region: string,
  options: YouTubeDiscoverOptions = {},
  request: typeof fetch = fetch
): Promise<YouTubeVideo[]> {
  if (!key) throw new Error('Guarda tu clave de YouTube Data API en Ajustes → General.')
  if (!/^[A-Z]{2}$/.test(region)) throw new Error('Usa un código de país de dos letras.')
  async function list<T>(endpoint: string, parameters: Record<string, string>): Promise<T[]> {
    const url = new URL('https://www.googleapis.com/youtube/v3/' + endpoint)
    url.search = new URLSearchParams({ ...parameters, key }).toString()
    const response = await request(url, { signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!response.ok) {
      const reason = await response.json().then(body => (body as { error?: { errors?: { reason?: string }[] } })?.error?.errors?.[0]?.reason).catch(() => '')
      throw new Error(reason === 'quotaExceeded' || reason === 'dailyLimitExceeded'
        ? 'Se agotó la cuota de YouTube Data API.' : 'YouTube devolvió HTTP ' + response.status + '. Revisa la clave, los permisos y la cuota.')
    }
    const body = await response.json() as { items?: T[] }
    return body.items ?? []
  }
  const q = term.trim().slice(0, 200)
  const period = PERIOD_DAYS[options.period ?? 'week']
  let items: Item[]
  if (q) {
    const found = await list<Item>('search', {
      part: 'snippet', type: 'video', q, order: options.order === 'date' ? 'date' : 'viewCount', maxResults: '50', regionCode: region,
      publishedAfter: new Date(Date.now() - period * 86400000).toISOString(),
      ...(options.duration && options.duration !== 'any' ? { videoDuration: options.duration } : {}),
      ...(options.language && /^[a-z]{2}$/.test(options.language) ? { relevanceLanguage: options.language } : {})
    })
    const ids = found.flatMap(row => typeof row.id === 'object' && row.id.videoId ? [row.id.videoId] : [])
    if (!ids.length) return []
    items = await list<Item>('videos', { part: 'snippet,statistics,contentDetails,status', id: ids.join(',') })
  } else {
    items = await list<Item>('videos', { part: 'snippet,statistics,contentDetails,status', chart: 'mostPopular', regionCode: region, maxResults: '50' })
  }
  const valid = items.filter(item => typeof item.id === 'string' && /^[\w-]{11}$/.test(item.id) && item.snippet)
  // One cheap call for every channel's audience size: a big channel's view
  // count means something different from a small one's.
  const channelIds = [...new Set(valid.flatMap(item => item.snippet?.channelId ? [item.snippet.channelId] : []))]
  const subscribers = new Map<string, number | null>()
  if (channelIds.length) {
    const channels = await list<ChannelItem>('channels', { part: 'statistics', id: channelIds.join(',') }).catch(() => [])
    for (const channel of channels) {
      if (channel.id) subscribers.set(channel.id, channel.statistics?.hiddenSubscriberCount ? null : Number(channel.statistics?.subscriberCount ?? 0))
    }
  }
  const now = Date.now()
  const videos: YouTubeVideo[] = valid.map(item => {
    const id = item.id as string
    const views = Number(item.statistics?.viewCount ?? 0)
    const likes = item.statistics?.likeCount === undefined ? null : Number(item.statistics.likeCount)
    const comments = item.statistics?.commentCount === undefined ? null : Number(item.statistics.commentCount)
    const publishedAt = item.snippet?.publishedAt ?? ''
    const hours = Math.max(1, (now - Date.parse(publishedAt || String(now))) / 3600000)
    const durationSec = parseIsoDuration(item.contentDetails?.duration)
    const channelId = item.snippet?.channelId ?? ''
    return {
      id, title: item.snippet?.title ?? '', channel: item.snippet?.channelTitle ?? '', channelId, views, publishedAt,
      thumbnail: thumbnailOf(id, item), durationSec, likes, comments,
      subscribers: subscribers.get(channelId) ?? null,
      viewsPerHour: Math.round(views / hours),
      engagement: likes !== null && views > 0 ? (likes + (comments ?? 0)) / views : null,
      isShort: durationSec > 0 && durationSec <= 180,
      live: item.snippet?.liveBroadcastContent === 'live',
      reusable: item.status?.license === 'creativeCommon'
    }
  })
  return videos.sort((a, b) => options.order === 'date' ? Date.parse(b.publishedAt) - Date.parse(a.publishedAt) : b.views - a.views)
}
