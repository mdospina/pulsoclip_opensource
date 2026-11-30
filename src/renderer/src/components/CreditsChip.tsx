import { useEffect, useState } from 'react'
import { Coins } from 'lucide-react'
import type { LicenseSnapshot } from '@shared/license'
import { useStore } from '../store'

/** Fired when something spends credits, so the balance in the top bar refreshes at once. */
export const CREDITS_CHANGED = 'pulsoclip:credits'

/**
 * Shows that the AI runs on PulsoClip credits and how many are left. It appears only
 * while credits are in use, so someone on their own keys sees nothing new.
 */
export default function CreditsChip(): React.JSX.Element | null {
  const setSettingsOpen = useStore((s) => s.setSettingsOpen)
  const settings = useStore((s) => s.settings)
  const [license, setLicense] = useState<LicenseSnapshot | null>(null)

  useEffect(() => {
    let active = true
    const load = (force: boolean): void => {
      const read = force ? window.cutawan.refreshLicense() : window.cutawan.getLicense()
      void read.then((l) => { if (active) setLicense(l) }).catch(() => undefined)
    }
    load(false)
    const refresh = (): void => load(true)
    window.addEventListener(CREDITS_CHANGED, refresh)
    const timer = setInterval(refresh, 3 * 60_000)
    return () => { active = false; window.removeEventListener(CREDITS_CHANGED, refresh); clearInterval(timer) }
    // The route can change in Settings, which refreshes `settings`.
  }, [settings])

  if (!license?.useCredits || license.credits === null) return null
  const low = license.credits < 30
  return (
    <button type="button" onClick={() => setSettingsOpen(true, 'license')} data-testid="credits-chip"
      title="La IA usa créditos de PulsoClip. Toca para ver tu licencia y tu saldo."
      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
        low ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25' : 'bg-surface-800 text-zinc-200 hover:bg-surface-700'}`}>
      <Coins size={14} aria-hidden /> {license.credits} créditos de IA
    </button>
  )
}
