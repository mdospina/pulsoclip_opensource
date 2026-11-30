import { afterEach, describe, expect, it, vi } from 'vitest'
import { chatPlatform, parseChatCountsCsv, type ChatPlatform } from '../src/shared/chatActivity'
import { collectStreamChat } from '../src/main/pipeline/streamChat'

class LocalSocket {
  static current: LocalSocket
  static CLOSING = 2
  readyState = 1
  sent: Record<string, unknown>[] = []
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  constructor(readonly url: string) { LocalSocket.current = this }
  send(payload: string): void { this.sent.push(JSON.parse(payload)) }
  receive(frame: object): void { this.onmessage?.({ data: JSON.stringify(frame) }) }
  close(): void { this.readyState = 3; this.onclose?.() }
}

afterEach(() => vi.unstubAllGlobals())

describe('live chat collection', () => {
  it.each(['YouTube', 'Kick', 'Twitch'] as ChatPlatform[])('subscribes to the recorded %s chat and counts normal messages', platform => {
    vi.stubGlobal('WebSocket', LocalSocket)
    const collector = collectStreamChat(platform, 'stream', { port: 8085, password: 'test' }, () => 61, vi.fn())
    const socket = LocalSocket.current
    expect(socket.url).toBe('ws://127.0.0.1:8085/')
    socket.receive({ request: 'Hello', authentication: { challenge: 'abc', salt: 'def' } })
    expect(socket.sent.at(-1)).toMatchObject({ request: 'Authenticate' })
    socket.receive({ id: 'Authenticate', status: 'ok' })
    if (platform !== 'YouTube') {
      expect(socket.sent.at(-1)).toMatchObject({ request: 'GetBroadcaster' })
      socket.receive({ id: 'GetBroadcaster', status: 'ok', connected: [platform.toLowerCase()],
        platforms: { twitch: { broadcastUser: 'stream' }, kick: { broadcasterLogin: 'stream' } } })
    }
    const type = platform === 'YouTube' ? 'Message' : 'ChatMessage'
    const event = { source: platform, type }
    const data = { broadcast: { id: 'stream' }, broadcaster: { login: 'stream' } }
    expect(socket.sent.at(-1)).toMatchObject({ request: 'Subscribe', events: { [platform]: [type] } })
    socket.receive({ id: 'Subscribe', status: 'ok' })
    for (let i = 0; i < 6; i++) socket.receive({ event, data })
    socket.receive({ event, data: { ...data, isTest: true } })
    socket.receive({ event: { ...event, type: 'Follow' }, data })
    if (platform === 'YouTube' || platform === 'Twitch')
      socket.receive({ event, data: { broadcast: { id: 'other' }, broadcaster: { login: 'other' } } })
    collector.close()
    socket.receive({ event, data })
    expect(collector.summary(180)).toEqual({ source: platform, messages: 6, peaks: [65], warning: undefined })
  })

  it('reports the wrong connected Kick channel and discards its messages', () => {
    vi.stubGlobal('WebSocket', LocalSocket)
    const collector = collectStreamChat('Kick', 'first', { port: 8080 }, () => 31, vi.fn())
    LocalSocket.current.receive({ id: 'GetBroadcaster', status: 'ok', connected: ['kick'],
      platforms: { kick: { broadcasterLogin: 'second' } } })
    expect(collector.summary(90)).toMatchObject({ messages: 0, peaks: [], warning: expect.stringContaining('recorded Kick channel') })
  })
})

describe('recording-relative chat data', () => {
  it('detects bursts relative to preceding bins and ignores rows outside the recording', () => {
    expect(parseChatCountsCsv('seconds,count\n0,2\n10,2\n20,2\n30,14\n40,14\n100,1000', 90))
      .toEqual({ source: 'CSV', messages: 34, peaks: [35] })
    expect(parseChatCountsCsv('seconds,count\n0,50\n10,50\n20,50\n30,50', 60).peaks).toEqual([])
    expect(() => parseChatCountsCsv('seconds,count\n-1,8', 60)).toThrow(/line 2/)
    expect(() => parseChatCountsCsv('seconds,count\n100,8', 60)).toThrow(/inside this video/)
  })
  it('recognizes platform links without matching unrelated hosts', () => {
    expect(chatPlatform('https://www.kick.com/example')).toBe('Kick')
    expect(chatPlatform('https://youtu.be/example')).toBe('YouTube')
    expect(chatPlatform('https://m.twitch.tv/example')).toBe('Twitch')
    expect(chatPlatform('https://nottwitch.tv/example')).toBeUndefined()
  })
})
