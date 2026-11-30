import { afterEach, expect, it, vi } from 'vitest'
import { discoverYouTube } from '../src/main/youtubeDiscovery'
import { synthesizeSpeech } from '../src/main/pipeline/openai'
import { subscriptionJSON } from '../src/main/subscription'
import { designThumbnail } from '../src/main/thumbnailDesign'
import { writeFile } from 'node:fs/promises'
import type { Clip, Project } from '@shared/types'

vi.mock('../src/main/subscription', () => ({ subscriptionJSON: vi.fn(), usesSubscription: () => true }))
vi.mock('../src/main/settings', () => ({
  getBrandingSettings: () => ({ enabled: false }),
  getAnalysisCredential: () => 'test-credential',
  getModelPreferences: () => ({ analysisModel: 'test-model' })
}))
vi.mock('../src/main/pipeline/ffmpeg', () => ({
  extractThumbnail: async (_path: string, time: number, dest: string) => writeFile(dest, String(time))
}))
afterEach(() => vi.unstubAllGlobals())

it('finds recent videos by topic and ranks the lookup results by their view count', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [{ id: { videoId: '12345678901' } }, { id: { videoId: '12345678902' } }] }))
    .mockResolvedValueOnce(Response.json({ items: ['12345678901','12345678902'].map((id,i) => ({ id, snippet: {title:id}, statistics:{viewCount:String(i+1)} })) }))
  const videos = await discoverYouTube('test', 'GTA', 'CO', {}, request)
  expect(videos.map(v => v.views)).toEqual([2,1])
  expect(request.mock.calls[0][0].searchParams.get('order')).toBe('viewCount')
  expect(request.mock.calls[0][0].searchParams.get('publishedAfter')).toBeTruthy()
})

it('adds thumbnail, duration, engagement, growth and channel size to each video', async () => {
  const published = new Date(Date.now() - 10 * 3600000).toISOString()
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ items: [{ id: { videoId: '12345678901' } }] }))
    .mockResolvedValueOnce(Response.json({ items: [{
      id: '12345678901',
      snippet: { title: 'GTA', channelId: 'UC1', channelTitle: 'Canal', publishedAt: published, thumbnails: { high: { url: 'https://i.ytimg.com/high.jpg' } } },
      statistics: { viewCount: '10000', likeCount: '800', commentCount: '200' },
      contentDetails: { duration: 'PT1M5S' },
      status: { license: 'creativeCommon' }
    }] }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'UC1', statistics: { subscriberCount: '52000' } }] }))
  const [video] = await discoverYouTube('test', 'GTA', 'CO', { period: 'month' }, request)
  expect(video).toMatchObject({
    thumbnail: 'https://i.ytimg.com/high.jpg', durationSec: 65, likes: 800, comments: 200, subscribers: 52000,
    isShort: true, reusable: true, engagement: 0.1
  })
  expect(video.viewsPerHour).toBeGreaterThan(900)
  expect(video.viewsPerHour).toBeLessThan(1100)
})

it('queries the regional chart directly and surfaces quota errors', async () => {
  const request = vi.fn().mockResolvedValue(Response.json({ error: { errors: [{reason:'quotaExceeded'}] } }, { status:403 }))
  await expect(discoverYouTube('test','','CO',{},request)).rejects.toThrow('cuota')
  expect(request.mock.calls[0][0].searchParams.get('chart')).toBe('mostPopular')
  expect(request).toHaveBeenCalledTimes(1)
})

it('sends personal voice synthesis only to ElevenLabs even in Codex mode', async () => {
  const request = vi.fn().mockResolvedValue(new Response(new Uint8Array(96)))
  vi.stubGlobal('fetch',request)
  expect(await synthesizeSpeech('test', {model:'eleven_multilingual_v2',voice:'personal',input:'Hola',speed:1.25})).toHaveLength(96)
  const [url, opts] = request.mock.calls[0]
  expect(url).toBe('https://api.elevenlabs.io/v1/text-to-speech/personal')
  expect(opts.headers['xi-api-key']).toBe('test')
  expect(JSON.parse(opts.body).voice_settings.speed).toBe(1.2)
})

it('attaches three clip frames to the AI route and returns its selected frame and headline', async () => {
  vi.mocked(subscriptionJSON).mockResolvedValue({selected:1,headline:'El portal secreto'})
  const clip = {title:'GTA', edit:{start:0,end:12,tightenCuts:false}} as Clip
  const result = await designThumbnail({video:{path:'synthetic'},transcript:null} as unknown as Project,clip)
  expect(result.selected).toBe(1)
  expect(new Set(result.frames).size).toBe(3)
  expect(result.headline).toBe('El portal secreto')
})
