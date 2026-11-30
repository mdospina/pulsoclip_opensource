import { describe, expect, it } from 'vitest'
import type { YouTubeVideo } from '@shared/types'
import { DEFAULT_FILTERS, filterVideos, nicheKeywords, topChannels, viralLabel, viralScore } from '@shared/youtubeViral'

function video(over: Partial<YouTubeVideo> = {}): YouTubeVideo {
  return {
    id: 'aaaaaaaaaaa', title: 'GTA 6 trailer', channel: 'Canal', channelId: 'UC1', views: 1000,
    publishedAt: '2026-01-01T00:00:00Z', thumbnail: '', durationSec: 600, likes: 10, comments: 1,
    subscribers: 100_000, viewsPerHour: 10, engagement: 0.01, isShort: false, live: false, reusable: false,
    ...over
  } as YouTubeVideo
}

describe('viralScore', () => {
  it('rates a small channel that exploded far above an ordinary upload', () => {
    const exploded = viralScore(video({ views: 800_000, viewsPerHour: 20_000, subscribers: 15_000, engagement: 0.06 }))
    const ordinary = viralScore(video({ views: 2_000, viewsPerHour: 20, subscribers: 500_000, engagement: 0.01 }))
    expect(exploded).toBeGreaterThanOrEqual(70)
    expect(ordinary).toBeLessThan(30)
    expect(viralLabel(exploded)).toBe('viral')
    expect(viralLabel(ordinary)).toBeNull()
  })

  it('stays within 0-100 and does not punish hidden channel sizes', () => {
    expect(viralScore(video({ views: 0, viewsPerHour: 0, subscribers: null, engagement: null }))).toBeGreaterThanOrEqual(0)
    expect(viralScore(video({ views: 1e9, viewsPerHour: 1e7, subscribers: 1, engagement: 1 }))).toBe(100)
    expect(viralScore(video({ subscribers: null }))).toBeGreaterThan(0)
  })
})

describe('filterVideos', () => {
  const small = video({ id: 'a', views: 90_000, subscribers: 5_000, viewsPerHour: 3000, isShort: true })
  const big = video({ id: 'b', views: 5_000_000, subscribers: 4_000_000, viewsPerHour: 800 })
  const hidden = video({ id: 'c', views: 20_000, subscribers: null, reusable: true })
  const all = [big, hidden, small]

  it('keeps small channels only when their size is known', () => {
    expect(filterVideos(all, { ...DEFAULT_FILTERS, maxSubscribers: 100_000 }).map(v => v.id)).toEqual(['a'])
  })
  it('filters by format, views and licence', () => {
    expect(filterVideos(all, { ...DEFAULT_FILTERS, format: 'short' }).map(v => v.id)).toEqual(['a'])
    expect(filterVideos(all, { ...DEFAULT_FILTERS, minViews: 1_000_000 }).map(v => v.id)).toEqual(['b'])
    expect(filterVideos(all, { ...DEFAULT_FILTERS, onlyReusable: true }).map(v => v.id)).toEqual(['c'])
  })
  it('sorts without changing the input', () => {
    const before = all.map(v => v.id)
    expect(filterVideos(all, { ...DEFAULT_FILTERS, sort: 'views' }).map(v => v.id)).toEqual(['b', 'a', 'c'])
    expect(filterVideos(all, { ...DEFAULT_FILTERS, sort: 'outlier' })[0].id).toBe('a')
    expect(all.map(v => v.id)).toEqual(before)
  })
})

describe('niche insights', () => {
  const titles = ['GTA 6 filtración mapa gigante', 'Nueva filtración del mapa de GTA 6', 'Rockstar confirma fecha', 'Fecha oficial confirmada GTA 6']
  const videos = titles.map((title, i) => video({ id: String(i), title, channelId: i < 3 ? 'UC1' : 'UC2', channel: i < 3 ? 'Uno' : 'Dos' }))

  it('lists recurring title words, leaving out the searched ones and stopwords', () => {
    const words = nicheKeywords(videos, 'GTA 6').map(k => k.word)
    expect(words).toContain('filtración')
    expect(words).toContain('mapa')
    expect(words).toContain('fecha')
    expect(words).not.toContain('gta')
    expect(words).not.toContain('nueva')
  })
  it('ranks the channels that appear most', () => {
    expect(topChannels(videos)[0]).toMatchObject({ channel: 'Uno', videos: 3 })
  })
})
