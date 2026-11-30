import { describe, expect, it } from 'vitest'
import { coverCrop, imageKind, thumbnailSize, thumbnailVideoFilter, isSafetyRefusal, frameOrder } from '../src/shared/thumbnailFormat'

it('asks the newer models for exact 16:9 and 9:16 and the older ones for their fixed sizes', () => {
  expect(thumbnailSize('gpt-image-2.6-sunburst', 'landscape')).toBe('1536x864')
  expect(thumbnailSize('gpt-image-2.5-flare', 'portrait')).toBe('864x1536')
  expect(thumbnailSize('gpt-image-1.5', 'landscape')).toBe('1536x1024')
  expect(thumbnailSize('gpt-image-1', 'portrait')).toBe('1024x1536')
  for (const size of ['1536x864', '864x1536']) {
    const [w, h] = size.split('x').map(Number)
    expect(w % 16).toBe(0)
    expect(h % 16).toBe(0)
    expect(w * h).toBeGreaterThanOrEqual(655_360)
  }
})

it('crops a 3:2 picture to 16:9 from the centre, and leaves exact shapes alone', () => {
  expect(coverCrop(1536, 1024, 'landscape')).toEqual({ sx: 0, sy: 80, sw: 1536, sh: 864 })
  expect(coverCrop(1024, 1536, 'portrait')).toEqual({ sx: 80, sy: 0, sw: 864, sh: 1536 })
  expect(coverCrop(1536, 864, 'landscape')).toEqual({ sx: 0, sy: 0, sw: 1536, sh: 864 })
  expect(coverCrop(864, 1536, 'portrait')).toEqual({ sx: 0, sy: 0, sw: 864, sh: 1536 })
  // A landscape picture asked for a portrait is cut down to a centred strip.
  expect(coverCrop(1536, 864, 'portrait')).toEqual({ sx: 525, sy: 0, sw: 486, sh: 864 })
  expect(coverCrop(0, 0, 'landscape')).toEqual({ sx: 0, sy: 0, sw: 0, sh: 0 })
})

it('tells PNG and JPEG by their first bytes', () => {
  expect(imageKind(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]))).toBe('png')
  expect(imageKind(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg')
  expect(imageKind(new Uint8Array([1, 2, 3]))).toBeNull()
})

describe('thumbnailVideoFilter', () => {
  it('only scales when the whole frame is used', () => {
    expect(thumbnailVideoFilter(1280, null)).toBe("scale='min(1280,iw)':-2")
  })

  it('crops to the game area in even pixels before scaling', () => {
    expect(thumbnailVideoFilter(1280, { x: 0.25, y: 0, width: 0.5, height: 1 })).toBe(
      "crop='trunc(iw*0.50000/2)*2':'trunc(ih*1.00000/2)*2':'trunc(iw*0.25000/2)*2':'trunc(ih*0.00000/2)*2',scale='min(1280,iw)':-2")
  })
})

describe('retrying a frame OpenAI refuses', () => {
  it('recognises the safety refusal and nothing else', () => {
    expect(isSafetyRefusal('OpenAI devolvió HTTP 400: Your request was rejected by the safety system. safety_violations=[violence].')).toBe(true)
    expect(isSafetyRefusal('OpenAI devolvió HTTP 403: verify your organization')).toBe(false)
    expect(isSafetyRefusal('This needs 14 image credits and your balance is 5.')).toBe(false)
  })

  it('tries the chosen frame first and then the others', () => {
    expect(frameOrder(1, 3)).toEqual([1, 0, 2])
    expect(frameOrder(0, 3)).toEqual([0, 1, 2])
    expect(frameOrder(9, 3)).toEqual([0, 1, 2])
    expect(frameOrder(0, 0)).toEqual([])
  })
})
