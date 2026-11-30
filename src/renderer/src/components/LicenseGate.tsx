import { useEffect, useState } from 'react'
import { Lock } from 'lucide-react'
import { isLocked, lockedMessage, type LicenseSnapshot } from '@shared/license'
import LicenseSection from './LicenseSection'

/**
 * Stops the app when the trial is over and no licence is active. The person can type a key, check
 * again, or open the pricing page. It checks again by itself, so it goes away as soon as a key works.
 */
export default function LicenseGate(): React.JSX.Element | null {
  const [license, setLicense] = useState<LicenseSnapshot | null>(null)

  useEffect(() => {
    let alive = true
    const read = (): void => { void window.cutawan.getLicense().then((l) => { if (alive) setLicense(l) }).catch(() => undefined) }
    read()
    const timer = setInterval(read, 5_000)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  if (!license || !isLocked(license)) return null
  const { title, body } = lockedMessage(license)
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="license-gate-title" data-testid="license-gate"
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-y-auto bg-surface-950 p-6">
      <div className="w-full max-w-lg">
        <div className="mb-5 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-500/15 text-accent-400"><Lock size={18} aria-hidden /></span>
          <div>
            <h1 id="license-gate-title" className="font-display text-xl">{title}</h1>
            <p className="mt-0.5 text-sm text-zinc-400">{body}</p>
          </div>
        </div>
        <button type="button" onClick={() => void window.cutawan.openPricing()} data-testid="license-gate-buy"
          className="mb-6 w-full rounded-xl bg-gradient-to-r from-accent-500 to-orange-400 px-4 py-3 text-sm font-semibold text-zinc-950">
          Comprar licencia
        </button>
        <LicenseSection />
      </div>
    </div>
  )
}
