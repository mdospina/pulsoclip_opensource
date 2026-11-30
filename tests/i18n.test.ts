import { describe, expect, it } from 'vitest'
import { createTranslator, resolveLanguage } from '../src/shared/i18n/translator'
import { ES } from '../src/shared/i18n/es'

const t = createTranslator({
  Settings: 'Ajustes',
  'Save changes': 'Guardar cambios',
  'Delete {0} clips?': '¿Eliminar {0} clips?',
  '{0} of {1} clips selected': '{0} de {1} clips seleccionados',
  'Export {0}': 'Exportar {0}',
  'Export {0} as {1}': 'Exportar {0} como {1}',
  Clips: 'Clips',
  'This needs {0} image credits and your balance is {1}.': 'Esto necesita {0} créditos de imágenes y tu saldo es {1}.'
})

describe('translator', () => {
  it('translates a whole text and keeps the spaces around it', () => {
    expect(t('Settings')).toBe('Ajustes')
    expect(t('  Settings\n')).toBe('  Ajustes\n')
    expect(t('Save   changes')).toBe('Guardar cambios')
  })

  it('leaves untranslated texts, numbers and what people wrote exactly as they are', () => {
    expect(t('My Settings video')).toBe('My Settings video')
    expect(t('Settings are saved automatically')).toBe('Settings are saved automatically')
    expect(t('12:34')).toBe('12:34')
    expect(t('')).toBe('')
  })

  it('fills templates with the values from the text, even when the order changes', () => {
    expect(t('Delete 3 clips?')).toBe('¿Eliminar 3 clips?')
    expect(t('2 of 9 clips selected')).toBe('2 de 9 clips seleccionados')
    expect(t('This needs 14 image credits and your balance is 5.')).toBe('Esto necesita 14 créditos de imágenes y tu saldo es 5.')
  })

  it('prefers the template with the most fixed text, and translates texts inside the values', () => {
    expect(t('Export clip as MP4')).toBe('Exportar clip como MP4')
    expect(t('Export Settings')).toBe('Exportar Ajustes')
  })

  it('drops the technical prefix Electron adds to errors from the main process', () => {
    expect(t("Error invoking remote method 'x:y': Error: Save changes")).toBe('Guardar cambios')
    expect(t("Error invoking remote method 'x:y': Something unknown")).toBe('Something unknown')
  })

  it('works through a long list quickly (the screen is translated as it changes)', () => {
    const start = Date.now()
    for (let i = 0; i < 20000; i++) t(i % 2 ? 'Settings' : `Delete ${i} clips?`)
    expect(Date.now() - start).toBeLessThan(2000)
  })
})

describe('language choice', () => {
  it('uses the persons choice, and the system language when on automatic', () => {
    expect(resolveLanguage('es', 'en-US')).toBe('es')
    expect(resolveLanguage('en', 'es-CO')).toBe('en')
    expect(resolveLanguage('auto', 'es-CO')).toBe('es')
    expect(resolveLanguage('auto', 'en-GB')).toBe('en')
    expect(resolveLanguage(undefined, 'ES')).toBe('es')
    expect(resolveLanguage('fr', 'pt-BR')).toBe('en')
  })
})

describe('the Spanish dictionary', () => {
  it('keeps the markers of every template, and never leaves a translation empty', () => {
    for (const [source, target] of Object.entries(ES)) {
      expect(target.trim().length, source).toBeGreaterThan(0)
      const markers = (text: string): string[] => [...new Set([...text.matchAll(/\{\d+\}/g)].map((m) => m[0]))].sort()
      expect(markers(target), source).toEqual(markers(source))
    }
  })
})
