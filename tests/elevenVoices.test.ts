import { afterEach, describe, expect, it, vi } from 'vitest'

let cloud: { base: string; key: string; instanceId: string } | null = null
let ownKey = ''
vi.mock('../src/main/license', () => ({ cloudRoute: () => cloud }))
vi.mock('../src/main/settings', () => ({ getElevenLabsKey: () => ownKey }))

import { isPreviewUrl, listVoices, previewVoice } from '../src/main/elevenVoices'

afterEach(() => { vi.restoreAllMocks(); cloud = null; ownKey = '' })

describe('voices for dubbing (app side)', () => {
  it('only plays samples served by ElevenLabs over https', () => {
    expect(isPreviewUrl('https://storage.googleapis.com/eleven-public-prod/voices/a.mp3')).toBe(true)
    expect(isPreviewUrl('https://api.elevenlabs.io/v1/x.mp3')).toBe(true)
    expect(isPreviewUrl('http://storage.googleapis.com/a.mp3')).toBe(false)
    expect(isPreviewUrl('https://evil.example.com/a.mp3')).toBe(false)
    expect(isPreviewUrl('https://elevenlabs.io.evil.com/a.mp3')).toBe(false)
    expect(isPreviewUrl('not a url')).toBe(false)
  })

  it('refuses other addresses without fetching them, and returns a playable data URL for good ones', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([1, 2, 3])))
    await expect(previewVoice('https://evil.example.com/a.mp3')).rejects.toThrow('no es válida')
    expect(fetch).not.toHaveBeenCalled()
    const data = await previewVoice('https://storage.googleapis.com/eleven-public-prod/voices/a.mp3')
    expect(data).toBe('data:audio/mpeg;base64,AQID')
  })

  it('asks the service for the list when PulsoClip credits are in use, never ElevenLabs directly', async () => {
    cloud = { base: 'https://api.test/v1', key: 'PULSO-AAAAA-BBBBB-CCCCC-DDDDD', instanceId: 'inst-1' }
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ voices: [{ id: 'V1', name: 'Ana', description: '', labels: [], previewUrl: 'https://storage.googleapis.com/a.mp3' }] }))
    expect((await listVoices()).map((v) => v.name)).toEqual(['Ana'])
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.test/v1/elevenlabs/voices')
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer PULSO-AAAAA-BBBBB-CCCCC-DDDDD', 'X-Pulso-Instance': 'inst-1' })
  })

  it('reads the persons own ElevenLabs library with their key, and explains what is missing', async () => {
    await expect(listVoices()).rejects.toThrow('clave de ElevenLabs')
    ownKey = 'xi-own'
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ voices: [
      { voice_id: 'Zed', name: 'Zed', labels: { gender: 'male' }, preview_url: 'https://storage.googleapis.com/z.mp3' },
      { voice_id: 'Ana', name: 'Ana', labels: {}, preview_url: 'https://storage.googleapis.com/a.mp3' },
      { voice_id: 'Mute', name: 'No sample', preview_url: '' }
    ] }))
    expect((await listVoices()).map((v) => v.name)).toEqual(['Ana', 'Zed'])
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ 'xi-api-key': 'xi-own' })
    fetch.mockResolvedValueOnce(new Response('no', { status: 401 }))
    await expect(listVoices()).rejects.toThrow('rechazó tu clave')
  })
})
