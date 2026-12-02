import { describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'

vi.mock('electron', () => ({ app: { getPath: () => join('C:', 'data'), getName: () => 'PulsoClip', isPackaged: true } }))
import { projectDir } from '../src/main/projects'
import { safePageUrl, urlArgs } from '../src/main/pipeline/ytdlp'

// Regression tests for the app-side leads of the first security audit (see docs/auditoria-seguridad.md).

describe('project ids never leave the projects folder', () => {
  it('accepts generated ids', () => {
    expect(projectDir('3f1c2b9e-0a4d-4c1e-9d55-1b2c3d4e5f60')).toContain('3f1c2b9e')
    expect(projectDir('atomic-read-test')).toContain('atomic-read-test')
  })

  it.each(['..', '../x', '..\\x', 'a/b', 'a\\b', 'C:\\Windows', '/etc', '', ' ', '.hidden', 'x'.repeat(65)])('refuses %j', (id) => {
    expect(() => projectDir(id)).toThrow('Invalid project id.')
  })

  it('refuses ids that are not strings', () => {
    expect(() => projectDir(undefined as unknown as string)).toThrow()
    expect(() => projectDir({ toString: () => 'ok' } as unknown as string)).toThrow()
  })
})

describe('the link given to yt-dlp cannot be read as an option', () => {
  it('puts the link after a terminator', () => {
    expect(urlArgs('https://example.com/watch?v=1')).toEqual(['--', 'https://example.com/watch?v=1'])
  })

  it.each(['--exec=calc', '-o /tmp/x', 'file:///C:/secret.mp4', 'ftp://example.com/a', 'javascript:alert(1)', 'not a link', ''])('refuses %j', (value) => {
    expect(() => urlArgs(value)).toThrow()
  })

  it('keeps an address reported by the site only when it is http(s)', () => {
    expect(safePageUrl('https://example.com/a', 'https://fallback.test/')).toBe('https://example.com/a')
    expect(safePageUrl('--exec=calc', 'https://fallback.test/')).toBe('https://fallback.test/')
    expect(safePageUrl('file:///etc/passwd', 'https://fallback.test/')).toBe('https://fallback.test/')
    expect(safePageUrl(undefined, 'https://fallback.test/')).toBe('https://fallback.test/')
  })
})
