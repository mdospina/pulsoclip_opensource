/**
 * Translates the app's texts from English into another language.
 *
 * The dictionary maps the English text exactly as it appears in the app to its translation. A text
 * with values inside, such as "Delete {0} clips?", is a template: {0}, {1}... stand for the parts
 * that change, and the translation uses the same markers (in any order). Only a text that matches
 * a whole entry is translated, so what people write themselves (titles, transcripts) is never touched.
 */
export type Dictionary = Record<string, string>

const ENTITIES: Record<string, string> = {
  '&apos;': "'", '&#39;': "'", '&quot;': '"', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&ldquo;': '“', '&rdquo;': '”',
  '&lsquo;': '‘', '&rsquo;': '’', '&rarr;': '→', '&larr;': '←', '&mdash;': '—', '&ndash;': '–', '&hellip;': '…', '&middot;': '·'
}
/** Texts written in JSX may carry HTML entities (&apos;); the screen shows the characters they stand for. */
const decodeEntities = (text: string): string => text.replace(/&(?:#39|[a-z]+);/g, (entity) => ENTITIES[entity] ?? entity)
const normalize = (text: string): string => decodeEntities(text).replace(/\s+/g, ' ').trim()
const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const MARKER = /\{(\d+)\}/
const ELECTRON_PREFIX = /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?([\s\S]*)$/

interface Template { pattern: RegExp; output: string; weight: number }

export function createTranslator(dictionary: Dictionary): (text: string) => string {
  const exact = new Map<string, string>()
  const templates: Template[] = []
  for (const [source, target] of Object.entries(dictionary)) {
    const key = normalize(source)
    if (!MARKER.test(key)) {
      exact.set(key, target)
      continue
    }
    const parts = key.split(/(\{\d+\})/)
    const pattern = parts.map((part) => (/^\{\d+\}$/.test(part) ? '([\\s\\S]*?)' : escapeRegExp(part))).join('')
    templates.push({ pattern: new RegExp(`^${pattern}$`), output: target, weight: parts.filter((p) => !/^\{\d+\}$/.test(p)).join('').length })
  }
  // The most specific template (the most fixed text) wins when several could match.
  templates.sort((a, b) => b.weight - a.weight)
  const cache = new Map<string, string | null>()

  const lookup = (core: string): string | null => {
    const hit = exact.get(core)
    if (hit !== undefined) return hit
    const electron = ELECTRON_PREFIX.exec(core)
    if (electron) return lookup(normalize(electron[1])) ?? electron[1]
    for (const template of templates) {
      const match = template.pattern.exec(core)
      if (match) return template.output.replace(/\{(\d+)\}/g, (_, index: string) => {
        const value = match[Number(index) + 1] ?? ''
        return lookup(normalize(value)) ?? value
      })
    }
    return null
  }

  return (text: string): string => {
    const core = normalize(text)
    if (!core || !/[A-Za-z]/.test(core)) return text
    let result = cache.get(core)
    if (result === undefined) {
      result = lookup(core)
      if (cache.size > 6000) cache.clear()
      cache.set(core, result)
    }
    if (result === null) return text
    // Keep the spaces around the text, since React often splits a sentence into several text nodes.
    return (/^\s*/.exec(text)?.[0] ?? '') + result + (/\s*$/.exec(text)?.[0] ?? '')
  }
}

/** The language the app shows: the person's choice, or the operating system's when it is on "auto". */
export function resolveLanguage(choice: string | undefined, systemLocale: string): 'es' | 'en' {
  if (choice === 'es' || choice === 'en') return choice
  return systemLocale.toLowerCase().startsWith('es') ? 'es' : 'en'
}
