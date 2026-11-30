export type ChatPlatform = 'Twitch' | 'Kick' | 'YouTube'

export interface ChatActivity {
  source: ChatPlatform | 'CSV'
  messages: number
  /** Strongest first. Times are seconds from the beginning of the recording. */
  peaks: number[]
  warning?: string
}

export function chatPlatform(url: string): ChatPlatform | undefined {
  let host: string
  try { host = new URL(url).hostname.toLowerCase() } catch { return }
  if (host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com')) return 'YouTube'
  if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) return 'Twitch'
  if (host === 'kick.com' || host.endsWith('.kick.com')) return 'Kick'
}

const BIN_SECONDS = 10

export class ChatCounts {
  private bins = new Map<number, number>()

  add(seconds: number, count = 1): void {
    const bin = Math.floor(seconds / BIN_SECONDS)
    this.bins.set(bin, (this.bins.get(bin) ?? 0) + count)
  }

  summarize(source: ChatActivity['source'], duration: number): ChatActivity {
    const candidates: { time: number; strength: number }[] = []
    let messages = 0
    for (const [bin, count] of this.bins) {
      if (bin * BIN_SECONDS >= duration) continue
      messages += count
      if (bin < 3 || count < 4) continue
      const history = Math.min(12, bin)
      let total = 0
      for (let i = 1; i <= history; i++) total += this.bins.get(bin - i) ?? 0
      const baseline = total / history
      const strength = (count - baseline) / Math.sqrt(baseline + 1)
      if (count >= 2 * baseline && strength >= 3) {
        const time = (bin * BIN_SECONDS + Math.min(duration, (bin + 1) * BIN_SECONDS)) / 2
        candidates.push({ time, strength })
      }
    }
    const peaks: number[] = []
    for (const candidate of candidates.sort((a, b) => b.strength - a.strength || a.time - b.time)) {
      if (peaks.every(time => Math.abs(time - candidate.time) >= 30)) peaks.push(candidate.time)
      if (peaks.length >= 24) break
    }
    return { source, messages, peaks }
  }
}

/** One row per message or group, aligned to the imported video. */
export function parseChatCountsCsv(text: string, duration: number): ChatActivity {
  const [header, ...rows] = text.trim().split(/\r?\n/)
  if (header.trim().toLowerCase() !== 'seconds,count')
    throw new Error('Use a CSV with the header seconds,count and times relative to this video.')
  const counts = new ChatCounts()
  let matched = false
  for (const [index, row] of rows.entries()) {
    if (!row.trim()) continue
    const cells = row.split(',').map(cell => cell.trim())
    const [seconds, count] = cells.map(Number)
    if (cells.length !== 2 || cells.includes('') || !Number.isFinite(seconds) || seconds < 0 ||
      !Number.isSafeInteger(count) || count < 0 || count > 1_000_000)
      throw new Error(`Invalid time or message count on CSV line ${index + 2}.`)
    if (seconds < duration) {
      counts.add(seconds, count)
      matched = true
    }
  }
  if (!matched) throw new Error('The CSV has no timestamps inside this video.')
  return counts.summarize('CSV', duration)
}
