import { createHash } from 'node:crypto'
import { ChatCounts, type ChatActivity, type ChatPlatform } from '@shared/chatActivity'
import type { StreamerBotOptions } from '@shared/types'

interface BotFrame {
  request?: string
  id?: string
  status?: string
  authentication?: { salt: string; challenge: string }
  platforms?: { kick?: { broadcasterLogin?: string }; twitch?: { broadcastUser?: string } }
  connected?: string[]
  event?: { source: string; type: string }
  data?: {
    broadcast?: { id?: string }
    broadcaster?: { login?: string }
    isTest?: boolean
    isInternal?: boolean
    meta?: { internal?: boolean; isTest?: boolean }
  }
}

/** Subscribe only to the chat matching the current recording on the local bot. */
export function collectStreamChat(platform: ChatPlatform, streamId: string, options: StreamerBotOptions,
  mediaTime: () => number, onStatus: (message: string) => void): { close(): void; summary(duration: number): ChatActivity } {
  const counts = new ChatCounts()
  const type = platform === 'YouTube' ? 'Message' : 'ChatMessage'
  let subscribed = false
  let finished = false
  let warning: string | undefined
  const socket = new WebSocket(`ws://127.0.0.1:${options.port}/`)
  const send = (request: string, extra: object = {}): void =>
    socket.send(JSON.stringify({ request, id: request, ...extra }))
  const close = (): void => {
    finished = true
    clearTimeout(timeout)
    if (socket.readyState < WebSocket.CLOSING) socket.close()
  }
  const fail = (message: string): void => {
    if (finished) return
    warning = message
    close()
    onStatus(message)
  }
  const timeout = setTimeout(() => fail('Chat connection timed out. Video capture continues.'), 10_000)
  const subscribe = (): void => send('Subscribe', { events: { [platform]: [type] } })
  const identify = (): void => {
    if (platform === 'YouTube') subscribe() // Each message carries its broadcast ID.
    else send('GetBroadcaster')
  }
  socket.onmessage = event => {
    if (finished || typeof event.data !== 'string') return
    let frame: BotFrame
    try { frame = JSON.parse(event.data) } catch { return }
    if (!frame || typeof frame !== 'object') return
    if (frame.request === 'Hello') {
      if (!frame.authentication) return identify()
      if (!options.password) return fail('Streamer.bot requires its WebSocket password. Video capture continues.')
      const digest = (input: string): string => createHash('sha256').update(input).digest('base64')
      const secret = digest(options.password + frame.authentication.salt)
      return send('Authenticate', { authentication: digest(secret + frame.authentication.challenge) })
    }
    if (frame.id === 'Authenticate') {
      if (frame.status === 'ok') return identify()
      return fail('Streamer.bot authentication failed. Video capture continues.')
    }
    if (frame.id === 'GetBroadcaster') {
      const login = platform === 'Kick' ? frame.platforms?.kick?.broadcasterLogin : frame.platforms?.twitch?.broadcastUser
      if (frame.status !== 'ok' || login?.toLowerCase() !== streamId.toLowerCase() ||
          !frame.connected?.includes(platform.toLowerCase()))
        return fail(`Connect the recorded ${platform} channel in Streamer.bot. Video capture continues.`)
      return subscribe()
    }
    if (frame.id === 'Subscribe') {
      if (frame.status !== 'ok') return fail('Streamer.bot rejected the chat subscription. Video capture continues.')
      clearTimeout(timeout)
      subscribed = true
      onStatus(`Listening for ${platform} chat reactions.`)
      return
    }
    const data = frame.data
    if (!subscribed || frame.event?.source !== platform || frame.event.type !== type || !data ||
      data.isTest || data.isInternal || data.meta?.isTest || data.meta?.internal) return
    if (platform === 'YouTube' && data.broadcast?.id !== streamId) return
    if (platform === 'Twitch' && data.broadcaster?.login && data.broadcaster.login.toLowerCase() !== streamId.toLowerCase()) return
    const time = mediaTime()
    if (time > 0) counts.add(time)
  }
  socket.onerror = () => fail('Could not connect to the local Streamer.bot WebSocket server. Video capture continues.')
  socket.onclose = () => fail('Streamer.bot disconnected. Chat coverage is incomplete.')
  return { close, summary: duration => ({ ...counts.summarize(platform, duration), warning }) }
}
