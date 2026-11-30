import { describe, expect, it } from 'vitest'
import type { YouTubeVideo } from '@shared/types'
import { rankEmergingChannels, trendingNiches } from '@shared/youtubeTrends'

function video(over: Partial<YouTubeVideo> = {}): YouTubeVideo {
  return {
    id: 'aaaaaaaaaaa', title: 'Un video', channel: 'Canal', channelId: 'UC1', views: 1000,
    publishedAt: '2026-01-01T00:00:00Z', thumbnail: 't.jpg', durationSec: 600, likes: 10, comments: 1,
    subscribers: 5_000, viewsPerHour: 10, engagement: 0.01, isShort: false, live: false, reusable: false,
    ...over
  } as YouTubeVideo
}

const NOW = Date.parse('2026-06-01T00:00:00Z')

describe('rankEmergingChannels', () => {
  const rocket = video({ id: 'r1', channelId: 'R', channel: 'Cohete', views: 400_000, viewsPerHour: 9000, subscribers: 8_000, channelCreatedAt: '2026-03-01T00:00:00Z' })
  const rocket2 = video({ id: 'r2', channelId: 'R', channel: 'Cohete', views: 120_000, viewsPerHour: 3000, subscribers: 8_000, channelCreatedAt: '2026-03-01T00:00:00Z' })
  const quiet = video({ id: 'q1', channelId: 'Q', channel: 'Tranquilo', views: 2_000, viewsPerHour: 8, subscribers: 9_000, channelCreatedAt: '2019-01-01T00:00:00Z' })
  const giant = video({ id: 'g1', channelId: 'G', channel: 'Gigante', views: 9_000_000, viewsPerHour: 40_000, subscribers: 5_000_000 })
  const hidden = video({ id: 'h1', channelId: 'H', channel: 'Oculto', views: 900_000, viewsPerHour: 20_000, subscribers: null })
  const tiny = video({ id: 't1', channelId: 'T', channel: 'Casi nadie', views: 50_000, viewsPerHour: 900, subscribers: 12 })

  it('keeps only known small channels and ranks the one taking off first', () => {
    const ranked = rankEmergingChannels([giant, quiet, hidden, rocket, tiny, rocket2], { maxSubscribers: 50_000, now: NOW })
    expect(ranked.map(c => c.channelId)).toEqual(['R', 'Q'])
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score)
  })

  it('groups a channel\'s videos, best first, with its totals and age', () => {
    const [first] = rankEmergingChannels([rocket2, rocket], { maxSubscribers: 50_000, now: NOW })
    expect(first.videos.map(v => v.id)).toEqual(['r1', 'r2'])
    expect(first.best.id).toBe('r1')
    expect(first.totalViews).toBe(520_000)
    expect(first.subscribers).toBe(8_000)
    expect(first.ageDays).toBe(92)
    expect(first.viewsPerSubscriber).toBeCloseTo(65, 0)
  })

  it('respects the size limit and an optional minimum', () => {
    expect(rankEmergingChannels([rocket, quiet], { maxSubscribers: 8_500, now: NOW }).map(c => c.channelId)).toEqual(['R'])
    expect(rankEmergingChannels([tiny], { maxSubscribers: 50_000, minSubscribers: 5, now: NOW })).toHaveLength(1)
  })

  it('scores a channel whose age is unknown without failing, and stays within 0-100', () => {
    const [only] = rankEmergingChannels([video({ views: 1e9, viewsPerHour: 1e7, subscribers: 1_000 })], { maxSubscribers: 50_000, now: NOW })
    expect(only.ageDays).toBeNull()
    expect(only.score).toBeLessThanOrEqual(100)
    expect(only.score).toBeGreaterThan(0)
  })
})

describe('trendingNiches', () => {
  const mk = (id: string, channelId: string, tags: string[] | undefined, vph: number, extra: Partial<YouTubeVideo> = {}): YouTubeVideo =>
    video({ id, channelId, channel: channelId, tags, viewsPerHour: vph, views: vph * 10, categoryId: '20', subscribers: 20_000, ...extra })

  it('finds topics shared by several different channels and ranks the hotter one first', () => {
    const niches = trendingNiches([
      mk('a', 'C1', ['gta 6', 'rockstar'], 9000), mk('b', 'C2', ['gta 6'], 7000), mk('c', 'C3', ['gta 6'], 8000),
      mk('d', 'C4', ['minecraft'], 500), mk('e', 'C5', ['minecraft'], 600)
    ])
    expect(niches.map(n => n.term)).toEqual(['gta 6', 'minecraft'])
    expect(niches[0]).toMatchObject({ channels: 3, videos: 3, smallChannels: 3, categories: ['Videojuegos'] })
    expect(niches[0].medianViewsPerHour).toBe(8000)
  })

  it('ignores a topic that only one channel pushes, and generic tags', () => {
    const niches = trendingNiches([
      mk('a', 'C1', ['solo yo', 'shorts', 'viral'], 5000), mk('b', 'C1', ['solo yo', 'shorts', 'viral'], 5000),
      mk('c', 'C2', ['shorts', 'viral'], 5000)
    ])
    expect(niches).toEqual([])
  })

  it('merges topics that describe the same videos into the stronger one', () => {
    const niches = trendingNiches([
      mk('a', 'C1', ['mundial 2026', 'mundial'], 9000), mk('b', 'C2', ['mundial 2026', 'mundial'], 9000)
    ])
    expect(niches).toHaveLength(1)
  })

  it('falls back to the words of the title when a video has no tags', () => {
    const niches = trendingNiches([
      mk('a', 'C1', undefined, 4000, { title: 'Terremoto sacude la ciudad' }), mk('b', 'C2', undefined, 3000, { title: 'Video del terremoto en directo' })
    ])
    expect(niches.map(n => n.term)).toContain('terremoto')
  })

  it('counts only small channels as room for newcomers, and respects the limit', () => {
    const list = [mk('a', 'C1', ['tema'], 9000, { subscribers: 4_000_000 }), mk('b', 'C2', ['tema'], 9000, { subscribers: 30_000 }), mk('c', 'C3', ['tema'], 9000, { subscribers: null })]
    expect(trendingNiches(list)[0].smallChannels).toBe(1)
    expect(trendingNiches(list, 0)).toEqual([])
  })
})
