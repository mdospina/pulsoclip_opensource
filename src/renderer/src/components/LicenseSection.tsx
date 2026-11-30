import { useEffect, useState } from 'react'
import { BadgeCheck, Coins } from 'lucide-react'
import { isLicenseKeyFormat, LICENSE_ENFORCED, licenseMessage, type LicenseSnapshot } from '@shared/license'
import { useStore } from '../store'

const tone: Record<LicenseSnapshot['status'], string> = {
  trial: 'border-accent-500/40 bg-accent-500/10',
  'trial-expired': 'border-red-500/40 bg-red-500/10',
  active: 'border-emerald-500/40 bg-emerald-500/10',
  offline: 'border-amber-500/40 bg-amber-500/10',
  'needs-check': 'border-amber-500/40 bg-amber-500/10',
  'wrong-version': 'border-red-500/40 bg-red-500/10',
  revoked: 'border-red-500/40 bg-red-500/10'
}

export default function LicenseSection(): React.JSX.Element {
  const [license, setLicense] = useState<LicenseSnapshot | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [imageCredits, setImageCredits] = useState<number | null>(null)

  useEffect(() => { void window.cutawan.getLicense().then(setLicense) }, [])
  useEffect(() => {
    if (license?.useCredits) void window.cutawan.getImageCredits().then(setImageCredits).catch(() => undefined)
  }, [license?.useCredits])

  const refreshSettings = useStore((s) => s.refreshSettings)

  const run = async (action: () => Promise<LicenseSnapshot>, done?: () => void): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setLicense(await action())
      done?.()
      // The AI route depends on the licence, so the rest of the app needs to see the change.
      await refreshSettings()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const isTrial = license?.isTrial === true
  const hasKey = !!license && license.keyMasked !== '' && !isTrial
  const canActivate = isLicenseKeyFormat(key) && !busy

  return (
    <div className="max-w-xl" data-testid="license-section">
      <label className="flex items-center gap-2 text-sm font-medium">
        <BadgeCheck size={15} className="text-accent-400" />
        Licencia
      </label>
      {!LICENSE_ENFORCED && <p className="mt-1 rounded-lg border border-surface-600 bg-surface-850 px-3 py-2 text-xs leading-relaxed text-zinc-400" data-testid="community-edition">Community edition. Everything that runs on your computer is free to use with your own API keys. A PulsoClip licence adds AI credits, moderated thumbnails and the official installer with updates.</p>}
      <p className="mt-1 text-xs text-zinc-500">
        Una licencia cubre PulsoClip en hasta 2 de tus computadores. Las funciones de IA en la nube se pagan con créditos.
      </p>

      {license && (
        <div className={`mt-4 rounded-xl border p-4 text-sm ${tone[license.status]}`} role="status">
          <p className="font-medium text-zinc-100">{licenseMessage(license)}</p>
          {hasKey && <p className="mt-1 font-mono text-xs text-zinc-400">{license.keyMasked}</p>}
          {!license.enforced && license.status === 'trial' && (
            <p className="mt-2 text-xs text-zinc-400">Por ahora PulsoClip no se bloquea mientras se prepara el servicio de licencias.</p>
          )}
        </div>
      )}

      {isTrial && license && (
        <div className="mt-3 rounded-xl border border-surface-600 bg-surface-850 px-4 py-3 text-sm" data-testid="trial-card">
          <p className="font-medium text-zinc-100">Tu prueba incluye</p>
          <ul className="mt-1 list-inside list-disc text-xs text-zinc-400">
            <li>Analizar un par de videos cortos con IA, de 5 a 10 minutos ({license.credits ?? 0} créditos de IA disponibles).</li>
            <li>Generar una miniatura con IA.</li>
            <li>Todo lo demás de la app, sin límite, durante {license.trialDaysLeft} {license.trialDaysLeft === 1 ? 'día' : 'días'}.</li>
          </ul>
          <button type="button" onClick={() => void window.cutawan.openPricing()}
            className="mt-3 rounded-lg bg-zinc-100 px-3 py-2 text-xs font-medium text-zinc-900">Comprar licencia</button>
        </div>
      )}

      {hasKey && license?.credits !== null && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-surface-600 bg-surface-850 px-4 py-3 text-sm">
          <Coins size={15} className="text-accent-400" aria-hidden />
          <span className="text-zinc-400">Créditos de IA <span className="text-zinc-500">(análisis, transcripción, doblaje)</span></span>
          <span className="ml-auto font-display text-base tabular-nums" data-testid="license-credits">{license?.credits}</span>
        </div>
      )}

      {hasKey && license?.credits !== null && (
        <div className="mt-3 rounded-xl border border-surface-600 bg-surface-850 px-4 py-3 text-sm">
          <p className="font-medium text-zinc-100">Recargar créditos de IA</p>
          <p className="mt-0.5 text-xs text-zinc-500">Se abre la página de pago en tu navegador. Cuando termines, pulsa "Verificar ahora" y verás el saldo nuevo.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {([[1, '1.000 créditos · $10'], [2, '2.750 créditos · $25'], [3, '6.000 créditos · $50']] as const).map(([pack, label]) => (
              <button key={pack} type="button" disabled={busy}
                onClick={() => void run(async () => { await window.cutawan.buyAiCredits(pack); return window.cutawan.getLicense() })}
                className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 hover:bg-surface-800 disabled:opacity-50" data-testid={`buy-ai-credits-${pack}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {hasKey && license?.useCredits && (
        <div className="mt-3 rounded-xl border border-surface-600 bg-surface-850 px-4 py-3 text-sm">
          <div className="flex items-center gap-2">
            <Coins size={15} className="text-accent-400" aria-hidden />
            <span className="text-zinc-400">Créditos de miniaturas</span>
            <span className="ml-auto font-display text-base tabular-nums" data-testid="image-credits">{imageCredits ?? '—'}</span>
          </div>
          <p className="mt-1 text-xs text-zinc-500">
            Cada miniatura gasta 14 créditos de miniaturas, más 1 crédito de IA por elegir el fotograma y el titular. Cada texto se revisa antes de crear la imagen, según la{' '}
            <a href="https://pulsoclip.online/acceptable-use.html" target="_blank" rel="noreferrer" className="underline">política de uso aceptable</a>.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {([[1, '10 miniaturas · $3,99'], [2, '30 miniaturas · $9,99']] as const).map(([pack, label]) => (
              <button key={pack} type="button" disabled={busy}
                onClick={() => void run(async () => { await window.cutawan.buyImageCredits(pack); return window.cutawan.getLicense() })}
                className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 hover:bg-surface-800 disabled:opacity-50" data-testid={`buy-image-credits-${pack}`}>
                Comprar {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {hasKey && license && (license.status === 'active' || license.status === 'offline') && (
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-surface-600 bg-surface-850 px-4 py-3 text-sm">
          <input type="checkbox" className="mt-1" checked={license.useCredits} disabled={busy}
            onChange={(e) => void run(() => window.cutawan.setLicenseCloud(e.target.checked))} data-testid="license-use-credits" />
          <span>
            <span className="font-medium text-zinc-100">Usar créditos de PulsoClip para la IA</span>
            <span className="mt-0.5 block text-xs text-zinc-500">
              Análisis, transcripción, miniaturas y doblaje se hacen con tus créditos, sin necesidad de claves propias.
              Desmárcalo para volver a usar tus propias claves de API.
            </span>
          </span>
        </label>
      )}

      {!hasKey ? (
        <form className="mt-4" onSubmit={(e) => { e.preventDefault(); if (canActivate) void run(() => window.cutawan.activateLicense(key), () => setKey('')) }}>
          <label className="block text-xs text-zinc-400" htmlFor="license-key">Clave de licencia
            <input
              id="license-key"
              className="input w-full font-mono"
              value={key}
              onChange={(e) => setKey(e.target.value.toUpperCase())}
              placeholder="PULSO-XXXXX-XXXXX-XXXXX-XXXXX"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <button type="submit" disabled={!canActivate}
            className="mt-3 rounded-lg bg-zinc-100 px-4 py-2 text-sm font-medium disabled:opacity-50">
            {busy ? 'Activando…' : 'Activar licencia'}
          </button>
        </form>
      ) : (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void run(() => window.cutawan.refreshLicense())}
            className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-200 hover:bg-surface-800 disabled:opacity-50">
            Verificar ahora
          </button>
          <button type="button" disabled={busy}
            onClick={() => { if (window.confirm('¿Desactivar la licencia en este computador? Podrás usarla en otro.')) void run(() => window.cutawan.deactivateLicense()) }}
            className="rounded-lg border border-surface-600 px-3 py-2 text-xs text-zinc-300 hover:bg-surface-800 disabled:opacity-50">
            Desactivar en este computador
          </button>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-xs text-red-400">{error}</p>}
    </div>
  )
}
