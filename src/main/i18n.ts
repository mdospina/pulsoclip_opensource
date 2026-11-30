import { createTranslator } from '../shared/i18n/translator'
import { ES } from '../shared/i18n/es'
import { getUiLanguage } from './settings'

const toSpanish = createTranslator(ES)

/** Translates a text of the main process (native dialog titles) into the language the app shows. */
export function tr(text: string): string {
  return getUiLanguage() === 'es' ? toSpanish(text) : text
}
