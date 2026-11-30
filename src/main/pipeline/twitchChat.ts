import { randomInt } from 'node:crypto'
import { ChatCounts, type ChatActivity } from '@shared/chatActivity'

/** Read public channel messages as a guest. Keep only recording-relative counts. */
export function collectTwitchChat(channelName: string, mediaTime: () => number, onStatus: (text: string) => void):
  { close(): void; summary(duration: number): ChatActivity } {
  const channel = channelName.toLowerCase()
  if (!/^[a-z0-9_]{1,25}$/.test(channel)) throw new Error('Invalid Twitch channel.')
  const counts = new ChatCounts()
  let active: WebSocket | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let retryDelay = 2000
  let messages = 0
  let lastStatus = 0
  let warning: string | undefined

  const close = (): void => {
    stopped = true
    clearTimeout(timer)
    if (active && active.readyState < WebSocket.CLOSING) active.close()
    active = undefined
  }

  function connect(): void {
    if (stopped) return
    const socket = new WebSocket('wss://irc-ws.chat.twitch.tv:443')
    active = socket
    const nick = 'justinfan' + randomInt(10000, 10000000)
    let joined = false
    timer = setTimeout(() => socket.close(), 12000)
    socket.onopen = () => {
      if (stopped) return
      socket.send('NICK ' + nick)
      socket.send('JOIN #' + channel)
    }
    socket.onmessage = event => {
      if (stopped || socket !== active || typeof event.data !== 'string') return
      for (const line of event.data.split('\r\n')) {
        const parsed = /^(?:@\S+ )?(?::(\S+) )?(\w+)(?: ([^ :]+))?(?: ([^ :]+))?(?: :(.*))?$/.exec(line)
        if (!parsed) continue
        const [, prefix, command, target, second, trailing] = parsed
        if (command === 'PING') {
          socket.send('PONG :' + (trailing ?? target ?? 'tmi.twitch.tv'))
          continue
        }
        if (command === 'RECONNECT') { socket.close(); return }
        if ((command === 'NOTICE' && /authentication failed|improperly formatted auth|banned|suspended/i.test(trailing ?? '')) ||
            (['403', '474'].includes(command) && second === '#' + channel)) {
          warning = 'Twitch declined guest chat access. Select Streamer.bot for a connected channel on your next capture.'
          close()
          onStatus(warning)
          return
        }
        const room = '#' + channel
        const channelJoined = (command === 'JOIN' && target === room && prefix?.split('!')[0] === nick) ||
          (command === '366' && second === room && target === nick)
        const message = command === 'PRIVMSG' && target === room
        if (!joined && (channelJoined || message)) {
          clearTimeout(timer)
          joined = true
          retryDelay = 2000
          onStatus(`Connected to #${channel}. Waiting for chat messages…`)
        }
        if (!message) continue
        const time = mediaTime()
        if (time <= 0) continue
        counts.add(time)
        messages++
        if (messages === 1 || Date.now() - lastStatus >= 2000) {
          lastStatus = Date.now()
          onStatus(`Recording chat from #${channel} · ${messages.toLocaleString()} ${messages === 1 ? 'message' : 'messages'}`)
        }
      }
    }
    socket.onerror = () => socket.close()
    socket.onclose = () => {
      if (stopped || socket !== active) return
      clearTimeout(timer)
      active = undefined
      warning = 'Public Twitch chat coverage was interrupted.'
      onStatus(`Twitch chat unavailable. Retrying in ${retryDelay / 1000}s. Video capture continues.`)
      timer = setTimeout(connect, retryDelay)
      retryDelay = Math.min(retryDelay * 2, 30000)
    }
  }
  connect()
  return { close, summary: duration => ({ ...counts.summarize('Twitch', duration), warning }) }
}
