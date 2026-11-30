import { describe, expect, it } from 'vitest'
import { discoverTrending, discoverYouTube, TRENDING_CATEGORIES, TRENDING_REGIONS } from '../src/main/youtubeDiscovery'

type Handler = (url: URL) => Response | object
const json = (body: object, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** A fake YouTube: each endpoint answers from `handlers`; every call is recorded. */
function fakeYouTube(handlers: Record<string, Handler>): { request: typeof fetch; calls: URL[] } {
  const calls: URL[] = []
  const request = (async (input: URL | string) => {
    const url = new URL(String(input))
    calls.push(url)
    const handler = handlers[url.pathname.replace('/youtube/v3/', '')]
    if (!handler) return json({ error: { errors: [{ reason: 'notFound' }] } }, 404)
    const out = handler(url)
    return out instanceof Response ? out : json(out)
  }) as typeof fetch
  return { request, calls }
}

const id = (n: number): string => String(n).padStart(11, 'a')
const hoursAgo = (h: number): string => new Date(Date.now() - h * 3_600_000).toISOString()
const videoItem = (n: number, over: Record<string, unknown> = {}): object => ({
  id: id(n),
  snippet: { title: `Video ${n}`, channelId: `UC${n}`, channelTitle: `Canal ${n}`, publishedAt: hoursAgo(10), tags: ['gta 6'], categoryId: '20', thumbnails: {} },
  statistics: { viewCount: String(n * 1000), likeCount: '10', commentCount: '2' },
  contentDetails: { duration: 'PT10M' }, status: {},
  ...over
})
const channelsFor = (url: URL): object => ({
  items: (url.searchParams.get('id') ?? '').split(',').map(cid => ({ id: cid, snippet: { publishedAt: '2025-01-01T00:00:00Z' }, statistics: { subscriberCount: '4200', videoCount: '37' } }))
})

describe('discoverYouTube', () => {
  it('reads several pages of a search, follows the page token and chunks the id lookups by 50', async () => {
    const pageOne = Array.from({ length: 50 }, (_, i) => ({ id: { videoId: id(i + 1) } }))
    const pageTwo = Array.from({ length: 30 }, (_, i) => ({ id: { videoId: id(i + 51) } }))
    const { request, calls } = fakeYouTube({
      search: (url) => url.searchParams.get('pageToken') ? { items: pageTwo } : { items: pageOne, nextPageToken: 'P2' },
      videos: (url) => ({ items: (url.searchParams.get('id') ?? '').split(',').map((v) => videoItem(Number(v.replace(/a/g, '')) || 1)) }),
      channels: channelsFor
    })
    const found = await discoverYouTube('KEY', 'gta 6', 'CO', { pages: 2 }, request)
    expect(calls.filter(c => c.pathname.endsWith('/search'))).toHaveLength(2)
    expect(calls.filter(c => c.pathname.endsWith('/search'))[1].searchParams.get('pageToken')).toBe('P2')
    // 80 videos -> two lookups (50 + 30), and no request ever carries more than 50 ids.
    const lookups = calls.filter(c => c.pathname.endsWith('/videos'))
    expect(lookups).toHaveLength(2)
    expect(Math.max(...[...lookups, ...calls.filter(c => c.pathname.endsWith('/channels'))].map(c => (c.searchParams.get('id') ?? '').split(',').length))).toBeLessThanOrEqual(50)
    expect(found.length).toBeGreaterThan(0)
  })

  it('stays on one page by default and caps pages at three', async () => {
    const { request, calls } = fakeYouTube({ search: () => ({ items: [{ id: { videoId: id(1) } }], nextPageToken: 'MORE' }), videos: () => ({ items: [videoItem(1)] }), channels: channelsFor })
    await discoverYouTube('KEY', 'tema', 'CO', {}, request)
    expect(calls.filter(c => c.pathname.endsWith('/search'))).toHaveLength(1)
    calls.length = 0
    await discoverYouTube('KEY', 'tema', 'CO', { pages: 9 }, request)
    expect(calls.filter(c => c.pathname.endsWith('/search'))).toHaveLength(3)
  })

  it('adds tags, category, the channel\'s age and size and its video count to each result', async () => {
    const { request } = fakeYouTube({ search: () => ({ items: [{ id: { videoId: id(7) } }] }), videos: () => ({ items: [videoItem(7)] }), channels: channelsFor })
    const [video] = await discoverYouTube('KEY', 'tema', 'CO', {}, request)
    expect(video).toMatchObject({ tags: ['gta 6'], categoryId: '20', subscribers: 4200, channelCreatedAt: '2025-01-01T00:00:00Z', channelVideoCount: 37, views: 7000 })
  })

  it('keeps a result without a size when the channel lookup fails', async () => {
    const { request } = fakeYouTube({ search: () => ({ items: [{ id: { videoId: id(2) } }] }), videos: () => ({ items: [videoItem(2)] }), channels: () => json({}, 500) })
    const [video] = await discoverYouTube('KEY', 'tema', 'CO', {}, request)
    expect(video.subscribers).toBeNull()
    expect(video.channelCreatedAt).toBeNull()
  })

  it('reports an exhausted quota in plain words and validates the inputs', async () => {
    const { request } = fakeYouTube({ search: () => json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403) })
    await expect(discoverYouTube('KEY', 'tema', 'CO', {}, request)).rejects.toThrow('Se agotó la cuota')
    await expect(discoverYouTube('', 'tema', 'CO', {}, request)).rejects.toThrow('clave')
    await expect(discoverYouTube('KEY', 'tema', 'Colombia', {}, request)).rejects.toThrow('país')
  })
})

describe('worldwide search', () => {
  it('does not limit a topic search to a country unless one is given', async () => {
    const { request, calls } = fakeYouTube({ search: () => ({ items: [{ id: { videoId: id(1) } }] }), videos: () => ({ items: [videoItem(1)] }), channels: channelsFor })
    await discoverYouTube('KEY', 'tema', '', {}, request)
    expect(calls.find(c => c.pathname.endsWith('/search'))?.searchParams.has('regionCode')).toBe(false)
    calls.length = 0
    await discoverYouTube('KEY', 'tema', 'CO', {}, request)
    expect(calls.find(c => c.pathname.endsWith('/search'))?.searchParams.get('regionCode')).toBe('CO')
  })

  it('with no topic reads the general chart of the main markets and merges them', async () => {
    const { request, calls } = fakeYouTube({ videos: (url) => ({ items: [videoItem(1), videoItem(TRENDING_REGIONS.indexOf(url.searchParams.get('regionCode') ?? '') + 2)] }), channels: channelsFor })
    const found = await discoverYouTube('KEY', '', '', {}, request)
    const charts = calls.filter(c => c.searchParams.get('chart') === 'mostPopular')
    expect(charts.map(c => c.searchParams.get('regionCode')).sort()).toEqual([...TRENDING_REGIONS].sort())
    expect(charts.every(c => !c.searchParams.has('videoCategoryId'))).toBe(true)
    // Video 1 comes from every market but is listed once.
    expect(found).toHaveLength(TRENDING_REGIONS.length + 1)
  })

  it('reads the declared spoken language of each video', async () => {
    const { request } = fakeYouTube({
      search: () => ({ items: [{ id: { videoId: id(3) } }, { id: { videoId: id(4) } }] }),
      videos: () => ({ items: [
        videoItem(3, { snippet: { title: 'a', channelId: 'UC3', channelTitle: 'c', publishedAt: hoursAgo(5), defaultAudioLanguage: 'es-419' } }),
        videoItem(4, { snippet: { title: 'b', channelId: 'UC4', channelTitle: 'c', publishedAt: hoursAgo(5) } })] }),
      channels: channelsFor
    })
    const byId = Object.fromEntries((await discoverYouTube('KEY', 'tema', '', {}, request)).map(v => [v.id, v.language]))
    expect(byId[id(3)]).toBe('es')
    expect(byId[id(4)]).toBeUndefined()
  })
})

describe('discoverTrending', () => {
  it('is worldwide by default: every category in every main market, each chart once', async () => {
    const { request, calls } = fakeYouTube({ videos: (url) => ({ items: [videoItem(TRENDING_REGIONS.indexOf(url.searchParams.get('regionCode') ?? '') + 1)] }), channels: channelsFor })
    const found = await discoverTrending('KEY', '', request)
    const charts = calls.filter(c => c.searchParams.get('chart') === 'mostPopular')
    expect(charts).toHaveLength(TRENDING_REGIONS.length * TRENDING_CATEGORIES.length)
    expect(new Set(charts.map(c => c.searchParams.get('regionCode')))).toEqual(new Set(TRENDING_REGIONS))
    expect(found).toHaveLength(TRENDING_REGIONS.length)
  })

  it('asks for the most popular videos of every category and sorts by growth speed', async () => {
    const { request, calls } = fakeYouTube({
      videos: (url) => {
        const category = url.searchParams.get('videoCategoryId') ?? ''
        const n = TRENDING_CATEGORIES.indexOf(category) + 1
        return { items: [videoItem(n, { snippet: { title: `V${n}`, channelId: `UC${n}`, channelTitle: `C${n}`, publishedAt: hoursAgo(10), tags: ['x'], categoryId: category } })] }
      },
      channels: channelsFor
    })
    const found = await discoverTrending('KEY', 'CO', request)
    const charts = calls.filter(c => c.pathname.endsWith('/videos'))
    expect(charts.map(c => c.searchParams.get('videoCategoryId'))).toEqual(TRENDING_CATEGORIES)
    expect(charts.every(c => c.searchParams.get('chart') === 'mostPopular' && c.searchParams.get('regionCode') === 'CO')).toBe(true)
    expect(found).toHaveLength(TRENDING_CATEGORIES.length)
    expect(found[0].viewsPerHour).toBeGreaterThanOrEqual(found[found.length - 1].viewsPerHour)
  })

  it('skips a category the country has no chart for and keeps the rest', async () => {
    let n = 0
    const { request } = fakeYouTube({
      videos: () => (++n === 2 ? json({ error: { errors: [{ reason: 'videoChartNotFound' }] } }, 404) : { items: [videoItem(n)] }),
      channels: channelsFor
    })
    expect(await discoverTrending('KEY', 'CO', request)).toHaveLength(TRENDING_CATEGORIES.length - 1)
  })

  it('stops with a clear message when the quota is gone, and fails when every category fails', async () => {
    const quota = fakeYouTube({ videos: () => json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, 403) })
    await expect(discoverTrending('KEY', 'CO', quota.request)).rejects.toThrow('Se agotó la cuota')
    // The first batch of charts finds out; the remaining ones are never requested.
    expect(quota.calls.length).toBeLessThanOrEqual(8)
    const broken = fakeYouTube({ videos: () => json({}, 400) })
    await expect(discoverTrending('KEY', 'CO', broken.request)).rejects.toThrow('HTTP 400')
  })
})
