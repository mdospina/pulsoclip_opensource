import { ES } from '@shared/i18n/es'
import { createTranslator } from '@shared/i18n/translator'

const ATTRIBUTES = ['placeholder', 'title', 'aria-label', 'alt', 'aria-description']
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'PRE', 'SVG'])
type Translate = (text: string) => string

function skipped(node: Node): boolean {
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  return !element || SKIP_TAGS.has(element.tagName.toUpperCase()) || element.closest('[data-notranslate],[contenteditable="true"]') !== null
}

/**
 * Shows the app in another language by translating the texts on screen as they appear (text, and
 * the placeholder, title and aria-label of elements), and the native dialogs. React keeps working
 * on its own English text: whenever it writes a new one, it is translated again.
 */
export function translateDocument(root: Node, translate: Translate): void {
  const written = new WeakMap<Node, string>()
  const text = (node: Text): void => {
    if (skipped(node)) return
    const current = node.nodeValue ?? ''
    if (written.get(node) === current) return
    const next = translate(current)
    if (next !== current) node.nodeValue = next
    written.set(node, next)
  }
  const attributes = (element: Element): void => {
    for (const name of ATTRIBUTES) {
      const current = element.getAttribute(name)
      if (current === null) continue
      const next = translate(current)
      if (next !== current) element.setAttribute(name, next)
    }
  }
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) { text(node as Text); return }
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_NODE) return
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (SKIP_TAGS.has((node as Element).tagName.toUpperCase())) return
      attributes(node as Element)
    }
    node.childNodes.forEach(walk)
  }

  walk(root)
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') text(record.target as Text)
      else if (record.type === 'attributes') attributes(record.target as Element)
      else record.addedNodes.forEach(walk)
    }
  })
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES })
}

/** Turns the translation on when the app is in Spanish. English is the language the texts are written in. */
export function startTranslation(language: 'es' | 'en'): void {
  document.documentElement.lang = language
  if (language !== 'es') return
  const translate = createTranslator(ES)
  const { confirm, alert, prompt } = window
  window.confirm = (message?: string) => confirm.call(window, translate(String(message ?? '')))
  window.alert = (message?: unknown) => alert.call(window, translate(String(message ?? '')))
  window.prompt = (message?: string, value?: string) => prompt.call(window, translate(String(message ?? '')), value)
  translateDocument(document.documentElement, translate)
}
