import { describe, expect, it, vi } from 'vitest'
import type { Clip } from '../src/shared/types'

vi.mock('../src/main/settings', () => ({
  getAnalysisCredential: () => null, getBrandingSettings: () => ({ enabled: false }), getModelPreferences: () => ({ analysisModel: 'm' })
}))
vi.mock('../src/main/pipeline/ffmpeg', () => ({ extractThumbnail: async () => null }))
vi.mock('../src/main/pipeline/openai', () => ({ chatJSON: async () => ({}) }))

import { thumbnailRegion } from '../src/main/thumbnailDesign'

const clip = (edit: Record<string, unknown>, visualLayout?: unknown): Clip => ({ edit, visualLayout }) as unknown as Clip
const game = { x: 0.1, y: 0.05, width: 0.7, height: 0.9 }

describe('thumbnailRegion', () => {
  it('uses the game area the person kept after removing the streamer camera', () => {
    expect(thumbnailRegion(clip({ gameRegion: game }))).toEqual(game)
  })

  it('uses the detected content panel when the layout is content-only', () => {
    const panels = { content: game, presenter: { x: 0.8, y: 0, width: 0.2, height: 0.3 } }
    expect(thumbnailRegion(clip({ compositionPreference: 'content-only' }, { panels }))).toEqual(game)
    // Not content-only: the camera is still part of the clip, so the whole frame is used.
    expect(thumbnailRegion(clip({ compositionPreference: 'auto' }, { panels }))).toBeNull()
  })

  it('uses the whole frame otherwise, and ignores a region that makes no sense', () => {
    expect(thumbnailRegion(clip({}))).toBeNull()
    expect(thumbnailRegion(clip({ gameRegion: { x: 0.9, y: 0, width: 0.5, height: 1 } }))).toBeNull()
  })
})
