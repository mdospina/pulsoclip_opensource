import { useMemo, useState } from 'react'
import { ExternalLink, Flame, Rocket, Users } from 'lucide-react'
import type { YouTubeVideo } from '@shared/types'
import { rankEmergingChannels, trendingNiches, type EmergingChannel, type TrendingNiche } from '@shared/youtubeTrends'

const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 })
const control = 'rounded-lg border border-surface-600 bg-surface-850 px-2.5 py-1.5 text-xs text-zinc-200'

export const CHANNEL_CAPS = [
  { value: 5_000, label: 'Hasta 5 mil' }, { value: 10_000, label: 'Hasta 10 mil' }, { value: 50_000, label: 'Hasta 50 mil' },
  { value: 100_000, label: 'Hasta 100 mil' }, { value: 500_000, label: 'Hasta 500 mil' }
]

function channelAge(days: number | null): string {
  if (days === null) return ''
  if (days < 45) return `canal de ${Math.max(1, days)} días`
  if (days < 700) return `canal de ${Math.round(days / 30)} meses`
  return `canal de ${(days / 365).toFixed(1).replace('.0', '').replace('.', ',')} años`
}

function ChannelCard({ channel, disabled, onImport }: { channel: EmergingChannel; disabled: boolean; onImport: (url: string) => void }): React.JSX.Element {
  const best = channel.best
  return <li className="flex gap-3 rounded-xl border border-surface-700 bg-surface-850 p-2.5">
    <a href={'https://www.youtube.com/watch?v=' + best.id} target="_blank" rel="noreferrer" className="block w-40 shrink-0 self-start" title="Abrir su mejor video en YouTube">
      <img src={best.thumbnail} alt="" loading="lazy" className="aspect-video w-full rounded-lg object-cover" />
    </a>
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex items-start gap-2">
        <a href={'https://www.youtube.com/channel/' + channel.channelId} target="_blank" rel="noreferrer"
          className="flex min-w-0 flex-1 items-center gap-1 font-semibold leading-snug hover:underline" title="Abrir el canal en YouTube">
          <span className="truncate">{channel.channel}</span><ExternalLink size={11} className="shrink-0 text-zinc-500" aria-hidden />
        </a>
        <span title="Qué tan fuerte despega este canal pequeño: velocidad, vistas frente a su audiencia, constancia y juventud"
          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gradient-to-r from-[#ff4d8d] to-[#ff7a59] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-zinc-900">
          <Rocket size={11} aria-hidden /> {channel.score}
        </span>
      </div>
      <p className="truncate text-zinc-400">
        <Users size={11} className="mr-1 inline text-zinc-500" aria-hidden />{compact.format(channel.subscribers)} suscriptores
        {channelAge(channel.ageDays) && ` · ${channelAge(channel.ageDays)}`}
      </p>
      <p className="line-clamp-1 text-zinc-300">{best.title}</p>
      <p className="flex flex-wrap gap-x-3 gap-y-0.5">
        <span><span className="text-zinc-500">Vistas </span>{compact.format(channel.totalViews)}</span>
        <span><span className="text-zinc-500">Vistas/h </span>{compact.format(channel.medianViewsPerHour)}</span>
        <span title="Vistas de sus videos por cada suscriptor"><span className="text-zinc-500">Vistas/suscriptores </span>{channel.viewsPerSubscriber.toFixed(1)}×</span>
        <span><span className="text-zinc-500">Videos en el periodo </span>{channel.videos.length}</span>
      </p>
      <div className="flex items-center gap-2 pt-0.5">
        {channel.videos.length > 1 && <span className="rounded bg-accent-500/15 px-1.5 py-0.5 text-[10px] text-accent-400" title="Más de un video suyo está funcionando: es el canal, no un golpe de suerte">Constante</span>}
        <button disabled={disabled} className="ml-auto rounded-lg border border-surface-600 px-3 py-1 text-zinc-100 hover:bg-surface-700 disabled:opacity-50"
          onClick={() => onImport('https://www.youtube.com/watch?v=' + best.id)}>Clipear su mejor video</button>
      </div>
    </div>
  </li>
}

/** The small channels taking off right now, from the videos of a topic search. */
export function EmergingChannels({ rows, cap, onCap, disabled, onImport }: {
  rows: YouTubeVideo[]; cap: number; onCap: (cap: number) => void; disabled: boolean; onImport: (url: string) => void
}): React.JSX.Element {
  const channels = useMemo(() => rankEmergingChannels(rows, { maxSubscribers: cap }), [rows, cap])
  const hidden = useMemo(() => rows.filter(v => v.subscribers === null).length, [rows])
  return <div className="mt-3">
    <div className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-zinc-400">Tamaño del canal
        <select aria-label="Tamaño máximo del canal" className={control} value={cap} onChange={e => onCap(Number(e.target.value))}>
          {CHANNEL_CAPS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <span className="ml-auto text-zinc-500">{channels.length} canales emergentes</span>
    </div>
    <p className="mt-2 text-[11px] text-zinc-500">
      Canales pequeños con videos recientes que crecen más rápido que su audiencia. Un canal sube en la lista si sus videos suman muchas vistas frente a sus suscriptores,
      crecen rápido, tiene más de un video funcionando y es joven.{hidden > 0 && (hidden === 1 ? ' Se omite 1 video cuyo canal oculta su número de suscriptores.' : ` Se omiten ${hidden} videos cuyo canal oculta su número de suscriptores.`)}
    </p>
    {channels.length === 0
      ? <p className="mt-3 text-zinc-400">No hay canales de ese tamaño en estos resultados. Sube el tamaño máximo, amplía el periodo o prueba otro nicho.</p>
      : <ul className="mt-3 max-h-[30rem] space-y-2 overflow-y-auto pr-1">
        {channels.map(c => <ChannelCard key={c.channelId} channel={c} disabled={disabled} onImport={onImport} />)}
      </ul>}
  </div>
}

function NicheCard({ niche, onPick, disabled }: { niche: TrendingNiche; onPick: (term: string, mode: 'videos' | 'channels') => void; disabled: boolean }): React.JSX.Element {
  return <li className="flex gap-3 rounded-xl border border-surface-700 bg-surface-850 p-2.5">
    <a href={'https://www.youtube.com/watch?v=' + niche.sample.id} target="_blank" rel="noreferrer" className="block w-32 shrink-0 self-start" title={niche.sample.title}>
      <img src={niche.sample.thumbnail} alt="" loading="lazy" className="aspect-video w-full rounded-lg object-cover" />
    </a>
    <div className="min-w-0 flex-1 space-y-1">
      <div className="flex items-start gap-2">
        <strong className="flex-1 leading-snug">{niche.term}</strong>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-500/15 px-2 py-0.5 text-[11px] font-semibold text-accent-400"><Flame size={11} aria-hidden /> {compact.format(niche.medianViewsPerHour)} vistas/h</span>
      </div>
      <p className="text-zinc-400">
        {niche.channels} canales · {niche.videos} videos · {compact.format(niche.views)} vistas
        {niche.smallChannels > 0 && <span className="text-emerald-300"> · {niche.smallChannels} {niche.smallChannels === 1 ? 'canal pequeño' : 'canales pequeños'}</span>}
        {niche.categories.length > 0 && <span className="text-zinc-500"> · {niche.categories.join(', ')}</span>}
      </p>
      <div className="flex items-center gap-2 pt-0.5">
        <button disabled={disabled} onClick={() => onPick(niche.term, 'channels')} className="rounded-lg border border-surface-600 px-3 py-1 text-zinc-100 hover:bg-surface-700 disabled:opacity-50">Ver canales emergentes</button>
        <button disabled={disabled} onClick={() => onPick(niche.term, 'videos')} className="rounded-lg border border-surface-600 px-3 py-1 text-zinc-100 hover:bg-surface-700 disabled:opacity-50">Ver videos</button>
      </div>
    </div>
  </li>
}

/** The topics several channels are riding right now, from the most popular videos of each category. */
export function TrendingNiches({ language, disabled, onPick }: {
  language: string; disabled: boolean; onPick: (term: string, mode: 'videos' | 'channels') => void
}): React.JSX.Element {
  const [videos, setVideos] = useState<YouTubeVideo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      setVideos(await window.cutawan.discoverYouTubeTrending())
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  // The language is a filter over what was loaded, so changing it costs no quota.
  const niches = useMemo(() => videos && trendingNiches(language ? videos.filter(v => v.language === language) : videos), [videos, language])
  return <div className="mt-3">
    <div className="flex flex-wrap items-center gap-2">
      <button disabled={disabled || busy} onClick={() => void load()} className="rounded-lg bg-zinc-100 px-4 py-2 font-medium disabled:opacity-50">
        {busy ? 'Buscando…' : niches ? 'Actualizar nichos' : 'Buscar nichos del momento'}
      </button>
    </div>
    <p className="mt-2 text-[11px] text-zinc-500">
      Temas que varios canales distintos están aprovechando ahora mismo en el mundo, según los videos más populares de cada categoría en los diez mercados principales.
      Gasta unas 120 unidades de tu cuota diaria de YouTube (una búsqueda normal gasta 100); cambiar el idioma después no gasta más.
    </p>
    {error && <p role="alert" className="mt-2 text-red-400">{error}</p>}
    {niches?.length === 0 && <p className="mt-3 text-zinc-400">Ahora mismo no se repite ningún tema entre canales distintos con ese idioma. Prueba con otro idioma o con todos.</p>}
    {niches && niches.length > 0 && <ul className="mt-3 max-h-[32rem] space-y-2 overflow-y-auto pr-1">
      {niches.map(n => <NicheCard key={n.term} niche={n} disabled={disabled} onPick={onPick} />)}
    </ul>}
  </div>
}
