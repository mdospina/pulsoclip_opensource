import { expect, it, vi } from 'vitest'
import { generateAiThumbnail, isMissingModel, parseImageDataUrl, thumbnailPrompt } from '../src/main/thumbnailGenerate'

const PNG = 'data:image/png;base64,' + Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0]).toString('base64')
const JPG = 'data:image/jpeg;base64,' + Buffer.from('frame-bytes').toString('base64')

it('asks the current image model to redraw the frame with the headline, and attaches the logo', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ data: [{ b64_json: 'QUJD' }] }))
  const out = await generateAiThumbnail('sk-test', 'GTA coches', { frame: JPG, headline: '¡COCHES SECRETOS!', aspect: 'landscape' }, PNG, send)
  expect(out).toBe('data:image/png;base64,QUJD')
  const [url, init] = send.mock.calls[0]
  expect(url).toBe('https://api.openai.com/v1/images/edits')
  expect(init.headers.Authorization).toBe('Bearer sk-test')
  const form = init.body as FormData
  expect(form.get('model')).toBe('gpt-image-2.6-sunburst')
  expect(form.get('size')).toBe('1536x864')
  expect(form.getAll('image[]')).toHaveLength(2)
  expect(String(form.get('prompt'))).toContain('¡COCHES SECRETOS!')
  expect(String(form.get('prompt'))).toContain('top-right')
})

it('uses the portrait size for Shorts and skips the logo when there is none', async () => {
  const send = vi.fn().mockResolvedValue(Response.json({ data: [{ b64_json: 'QUJD' }] }))
  await generateAiThumbnail('sk-test', 't', { frame: JPG, headline: 'Hola', aspect: 'portrait' }, null, send)
  const form = send.mock.calls[0][1].body as FormData
  expect(form.get('size')).toBe('864x1536')
  expect(form.getAll('image[]')).toHaveLength(1)
  expect(thumbnailPrompt({ headline: 'x', aspect: 'portrait', hasLogo: false, title: 't' })).not.toContain('channel logo')
})

it('explains a missing key, a bad frame and organisation verification', async () => {
  await expect(generateAiThumbnail('', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null)).rejects.toThrow('clave de OpenAI')
  await expect(generateAiThumbnail('k', 't', { frame: 'http://evil/x.png', headline: 'x', aspect: 'landscape' }, null)).rejects.toThrow('imagen válida')
  const denied = vi.fn().mockResolvedValue(Response.json({ error: { message: 'Your organization must be verified.' } }, { status: 403 }))
  await expect(generateAiThumbnail('k', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null, denied)).rejects.toThrow('verificar tu organización')
})

it('only accepts base64 image data URLs', () => {
  expect(parseImageDataUrl(JPG)?.mime).toBe('image/jpeg')
  expect(parseImageDataUrl('data:text/html;base64,AAAA')).toBeNull()
  expect(parseImageDataUrl('https://example.com/a.png')).toBeNull()
})

it('falls back to the next model when OpenAI says the first one does not exist, and remembers the one that works', async () => {
  const tried: string[] = []
  const ok = () => Response.json({ data: [{ b64_json: 'QUJD' }] })
  const gone = () => Response.json({ error: { message: "The model 'gpt-image-2.6-sunburst' does not exist or you do not have access to it." } }, { status: 400 })
  // The form is reused between attempts, so record the model at the moment of each call.
  const send = vi.fn(async (_url: unknown, init: { body: FormData }) => {
    tried.push(String(init.body.get('model')))
    return tried.length === 1 ? gone() : ok()
  })
  await generateAiThumbnail('sk-test', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null, send as unknown as typeof fetch)
  expect(tried).toEqual(['gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst'])
  const next: string[] = []
  const again = vi.fn(async (_url: unknown, init: { body: FormData }) => { next.push(String(init.body.get('model'))); return ok() })
  await generateAiThumbnail('sk-test', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null, again as unknown as typeof fetch)
  expect(next).toEqual(['gpt-image-2.5-sunburst'])
})

it('stops with a clear message when no known model is accepted, and does not retry other errors', async () => {
  const gone = vi.fn().mockImplementation(() => Response.json({ error: { message: 'The model does not exist' } }, { status: 400 }))
  await expect(generateAiThumbnail('sk-test', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null, gone)).rejects.toThrow('no reconoce ninguno')
  expect(gone).toHaveBeenCalledTimes(6)
  const limited = vi.fn().mockResolvedValue(Response.json({ error: { message: 'slow down' } }, { status: 429 }))
  await expect(generateAiThumbnail('sk-test', 't', { frame: JPG, headline: 'x', aspect: 'landscape' }, null, limited)).rejects.toThrow('demasiadas peticiones')
  expect(limited).toHaveBeenCalledTimes(1)
  expect(isMissingModel(400, "The model 'x' does not exist")).toBe(true)
  expect(isMissingModel(403, 'The model does not exist')).toBe(false)
  expect(isMissingModel(400, 'Bad size')).toBe(false)
})
