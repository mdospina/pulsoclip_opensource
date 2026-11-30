import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { collectTwitchChat } from '../src/main/pipeline/twitchChat'

class Socket {
  static connections: Socket[] = []
  static CLOSING = 2
  readyState = 1
  onopen?: () => void
  onmessage?: (event: { data: string }) => void
  onclose?: () => void
  sent: string[] = []
  constructor() { Socket.connections.push(this) }
  send(line: string): void { this.sent.push(line) }
  receive(data: string): void { this.onmessage?.({ data }) }
  close(): void { this.readyState = 3; this.onclose?.() }
}

describe('public Twitch chat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    Socket.connections = []
    vi.stubGlobal('WebSocket', Socket)
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('joins as a guest, answers keepalive and counts only messages in the recorded channel', () => {
    const status = vi.fn()
    const chat = collectTwitchChat('IShowSpeed', () => 42, status)
    const [socket] = Socket.connections
    socket.onopen?.()
    const nick = socket.sent[0].slice(5)
    expect(nick).toMatch(/^justinfan\d+$/)
    expect(socket.sent[1]).toBe('JOIN #ishowspeed')
    socket.receive(`:tmi.twitch.tv 366 ${nick} #ishowspeed :End of /NAMES list\r\nPING :tmi.twitch.tv\r\n`)
    expect(status).toHaveBeenCalledWith(expect.stringContaining('Waiting'))
    expect(socket.sent.at(-1)).toBe('PONG :tmi.twitch.tv')
    socket.receive(':u!u@u PRIVMSG #other :hi\r\n:u!u@u PRIVMSG #ishowspeed :first real message\r\n')
    socket.receive('@id=id :u!u@u PRIVMSG #ishowspeed :another message')
    expect(chat.summary(70).messages).toBe(2)
    expect(status).toHaveBeenCalledWith(expect.stringContaining('1 message'))
    socket.receive(':tmi.twitch.tv RECONNECT')
    vi.advanceTimersByTime(2000)
    expect(Socket.connections).toHaveLength(2)
    Socket.connections[1].receive(':u!u@u PRIVMSG #ishowspeed :reconnected')
    expect(chat.summary(70)).toMatchObject({ messages: 3, warning: expect.any(String) })
    chat.close()
    vi.advanceTimersByTime(60000)
    expect(Socket.connections).toHaveLength(2)
  })

  it('stops retries after closing during backoff or an explicit denial', () => {
    const a = collectTwitchChat('demo', () => 42, vi.fn())
    Socket.connections[0].close()
    a.close()
    vi.advanceTimersByTime(60000)
    const b = collectTwitchChat('demo', () => 42, vi.fn())
    Socket.connections[1].receive(':tmi.twitch.tv NOTICE * :Login authentication failed')
    vi.advanceTimersByTime(60000)
    expect(b.summary(70).warning).toContain('declined')
    expect(Socket.connections).toHaveLength(2)
  })
})
