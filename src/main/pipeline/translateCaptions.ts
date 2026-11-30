import { chatJSON } from './openai'

/**
 * Translates caption text segment by segment. The segment ids are echoed back
 * so a partial or reordered answer can never shift text onto the wrong line.
 */

const BATCH_SIZE = 40

const SYSTEM_PROMPT = `You translate subtitles for short videos. You receive numbered lines of dialogue and a target language.
- Translate each line into the target language, keeping its meaning, tone and slang. Keep it short and natural to read as a subtitle.
- Return every id exactly once, with only the translated text. Never merge, split, skip or reorder lines.
- Keep names, brands and game terms as they are. If a line is already in the target language, return it unchanged.`

const RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['translations'],
  properties: {
    translations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'text'],
        properties: { id: { type: 'integer' }, text: { type: 'string' } }
      }
    }
  }
} as const

export async function translateSegments(
  apiKey: string,
  model: string,
  segments: Array<{ id: number; text: string }>,
  language: string,
  signal?: AbortSignal
): Promise<Array<{ id: number; text: string }>> {
  const out: Array<{ id: number; text: string }> = []
  for (let i = 0; i < segments.length; i += BATCH_SIZE) {
    const batch = segments.slice(i, i + BATCH_SIZE)
    const res = await chatJSON<{ translations: Array<{ id: number; text: string }> }>(
      apiKey,
      model,
      [
        { role: 'system', content: SYSTEM_PROMPT },
        {
          role: 'user',
          content: `Target language: ${language}\n\nLines:\n${batch.map((s) => `${s.id}: ${s.text}`).join('\n')}`
        }
      ],
      'caption_translation',
      RESPONSE_SCHEMA as unknown as Record<string, unknown>,
      signal
    )
    const wanted = new Set(batch.map((s) => s.id))
    for (const item of res.translations ?? []) {
      const text = item.text?.trim()
      if (wanted.has(item.id) && text) out.push({ id: item.id, text })
    }
  }
  if (out.length === 0) throw new Error('The translation came back empty. Try again.')
  return out
}
