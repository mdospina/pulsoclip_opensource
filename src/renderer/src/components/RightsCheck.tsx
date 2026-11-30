import { useState } from 'react'

const KEY = 'pulsoclip:rights-ack'

/** What to say when someone tries to import or record without ticking the box. */
export const RIGHTS_REQUIRED = 'Antes de continuar, marca que tienes permiso para usar este contenido. / Please confirm you have permission to use this content.'

/**
 * Remembers, for this session only, that the person confirmed they may use the video they are about
 * to import or record. It starts unticked every time the app opens, so the confirmation is deliberate.
 */
export function useRightsAck(): [boolean, (value: boolean) => void] {
  const [ok, setOk] = useState<boolean>(() => {
    try { return sessionStorage.getItem(KEY) === '1' } catch { return false }
  })
  const set = (value: boolean): void => {
    setOk(value)
    try { if (value) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY) } catch { /* the box still works without storage */ }
  }
  return [ok, set]
}

/** The permission confirmation shown next to anything that brings in a video from a link or a live stream. */
export default function RightsCheck({ checked, onChange, disabled }: { checked: boolean; onChange: (value: boolean) => void; disabled?: boolean }): React.JSX.Element {
  return (
    <label className="mt-2 flex w-full max-w-xl cursor-pointer items-start gap-2 text-left text-xs text-zinc-400" data-testid="rights-check">
      <input type="checkbox" className="mt-0.5" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="text-zinc-200">Tengo permiso para usar este contenido</span>
        {' '}(es mío o su dueño me autorizó). / I have permission to use this content. Respeta los derechos de autor y las reglas de cada plataforma.
      </span>
    </label>
  )
}
