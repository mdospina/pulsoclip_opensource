import { useMemo, useState } from 'react'
import { Flame, Search, SlidersHorizontal, TrendingUp } from 'lucide-react'
import { EmergingChannels, TrendingNiches } from './YouTubeTrends'
import type { YouTubeDiscoverOptions, YouTubeVideo } from '@shared/types'
import {
  DEFAULT_FILTERS, NICHES, filterVideos, nicheKeywords, outlierRatio, topChannels, viralLabel, viralScore,
  type FormatFilter, type ResultFilters, type SortKey
} from '@shared/youtubeViral'

type Period = NonNullable<YouTubeDiscoverOptions['period']>
type Mode = 'videos' | 'channels' | 'niches'

const MODES: { value: Mode; label: string }[] = [
  { value: 'videos', label: 'Videos' }, { value: 'channels', label: 'Canales emergentes' }, { value: 'niches', label: 'Nichos del momento' }
]

const compact = new Intl.NumberFormat('es', { notation: 'compact', maximumFractionDigits: 1 })

/** The search is worldwide; the language only favours results spoken in it. Empty = every language. */
const LANGUAGES: { code: string; name: string }[] = [
  { code: '', name: 'Todos los idiomas' }, { code: 'es', name: 'Español' }, { code: 'en', name: 'Inglés' }, { code: 'pt', name: 'Portugués' }
]

const PERIODS: { value: Period; label: string }[] = [
  { value: 'day', label: '24 h' }, { value: 'week', label: '7 días' }, { value: 'month', label: '30 días' }
]

const FORMATS: { value: FormatFilter; label: string }[] = [
  { value: 'all', label: 'Todos' }, { value: 'long', label: 'Largos' }, { value: 'short', label: 'Shorts' }
]

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'viral', label: 'Más virales' },
  { value: 'speed', label: 'Crecen más rápido' },
  { value: 'outlier', label: 'Superan a su canal' },
  { value: 'views', label: 'Más vistas' },
  { value: 'engagement', label: 'Más interacción' },
  { value: 'date', label: 'Más recientes' }
]

const CHANNEL_SIZES = [
  { value: 0, label: 'Cualquier tamaño' }, { value: 10_000, label: 'Hasta 10 mil' },
  { value: 100_000, label: 'Hasta 100 mil' }, { value: 1_000_000, label: 'Hasta 1 M' }
]

const MIN_VIEWS = [
  { value: 0, label: 'Sin mínimo' }, { value: 10_000, label: '10 mil+' },
  { value: 100_000, label: '100 mil+' }, { value: 1_000_000, label: '1 M+' }
]

function duration(sec: number): string {
  if (sec <= 0) return ''
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

function age(iso: string): string {
  const hours = (Date.now() - Date.parse(iso)) / 3600000
  if (!Number.isFinite(hours)) return ''
  if (hours < 1) return 'hace menos de 1 h'
  if (hours < 48) return `hace ${Math.round(hours)} h`
  return `hace ${Math.round(hours / 24)} d`
}

const control = 'rounded-lg border border-surface-600 bg-surface-850 px-2.5 py-1.5 text-xs text-zinc-200'

function Segmented<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: string }[]; onChange: (value: T) => void
}): React.JSX.Element {
  return <div role="group" aria-label={label} className="inline-flex rounded-lg border border-surface-600 bg-surface-850 p-0.5">
    {options.map(o => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
      className={`rounded-md px-2.5 py-1 text-xs transition ${o.value === value ? 'bg-surface-600 text-zinc-50' : 'text-zinc-400 hover:text-zinc-200'}`}>{o.label}</button>)}
  </div>
}

function Field({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return <label className="flex flex-col gap-1 text-[11px] text-zinc-500">{label}{children}</label>
}

function Stat({ label, value }: { label: string; value: string }): React.JSX.Element {
  return <span className="whitespace-nowrap"><span className="text-zinc-500">{label} </span><span className="text-zinc-200">{value}</span></span>
}

function ScoreBadge({ score }: { score: number }): React.JSX.Element {
  const label = viralLabel(score)
  return <span title="Puntaje viral: velocidad de crecimiento, vistas frente al tamaño del canal e interacción"
    className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
      label === 'viral' ? 'bg-gradient-to-r from-[#ff4d8d] to-[#ff7a59] text-zinc-900'
        : label === 'rising' ? 'bg-accent-500/15 text-accent-400' : 'bg-surface-700 text-zinc-400'}`}>
    <Flame size={11} aria-hidden /> {score}{label === 'viral' ? ' · Viral' : label === 'rising' ? ' · En alza' : ''}
  </span>
}

export default function YouTubeSearch({ disabled, onImport }: { disabled: boolean; onImport: (url: string) => void }): React.JSX.Element {
  const [term, setTerm] = useState('')
  const [niche, setNiche] = useState('')
  const [language, setLanguage] = useState('')
  const [period, setPeriod] = useState<Period>('week')
  const [mode, setMode] = useState<Mode>('videos')
  const [channelCap, setChannelCap] = useState(50_000)
  const [filters, setFilters] = useState<ResultFilters>(DEFAULT_FILTERS)
  const [showFilters, setShowFilters] = useState(false)
  const [rows, setRows] = useState<YouTubeVideo[] | null>(null)
  const [searched, setSearched] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const setFilter = <K extends keyof ResultFilters>(key: K, value: ResultFilters[K]): void => setFilters(f => ({ ...f, [key]: value }))

  const search = async (query: string = niche || term, forMode: Mode = mode): Promise<void> => {
    setBusy(true)
    setError('')
    setRows(null)
    setSearched(query)
    try {
      setRows(await window.cutawan.discoverYouTube(query, '', { period, order: 'views', language: language || undefined, pages: forMode === 'channels' ? 2 : 1 }))
    } catch (err) { setError(err instanceof Error ? err.message : String(err)) }
    finally { setBusy(false) }
  }
  const pickNiche = (query: string): void => { setNiche(query); setTerm(''); void search(query) }
  const refine = (word: string): void => { setNiche(''); setTerm(word); void search(word) }
  const openTrend = (word: string, next: 'videos' | 'channels'): void => { setMode(next); setNiche(word); setTerm(''); void search(word, next) }

  const shown = useMemo(() => filterVideos(rows ?? [], filters), [rows, filters])
  const keywords = useMemo(() => nicheKeywords(rows ?? [], searched), [rows, searched])
  const channels = useMemo(() => topChannels(rows ?? []), [rows])
  const activeFilters = (filters.format !== 'all' ? 1 : 0) + (filters.minViews ? 1 : 0) + (filters.maxSubscribers ? 1 : 0) +
    (filters.minScore ? 1 : 0) + (filters.onlyReusable ? 1 : 0)

  return <details className="mb-4 rounded-2xl border border-surface-700 bg-surface-900 p-4 text-left text-xs">
    <summary className="flex cursor-pointer items-center gap-2 font-display text-[13px] text-zinc-100">
      <TrendingUp size={15} className="text-accent-400" aria-hidden /> Buscador de nichos virales
      <span className="ml-1 font-sans text-[11px] font-normal text-zinc-500">encuentra qué videos explotan y cuáles clipear</span>
    </summary>

    <div className="mt-3"><Segmented label="Qué buscar" value={mode} options={MODES} onChange={setMode} /></div>

    {mode !== 'niches' && <>
    <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Nichos">
      {NICHES.map(n => <button key={n.label} type="button" disabled={disabled || busy} onClick={() => pickNiche(n.query)}
        aria-pressed={niche === n.query}
        className={`rounded-full border px-3 py-1 transition disabled:opacity-50 ${niche === n.query
          ? 'border-accent-500/70 bg-accent-500/10 text-zinc-50' : 'border-surface-600 text-zinc-400 hover:border-surface-600 hover:text-zinc-100'}`}>
        {n.label}
      </button>)}
    </div>

    <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); setNiche(''); void search(term) }}>
      <div className="flex min-w-[12rem] flex-1 items-center gap-2 rounded-lg border border-surface-600 bg-surface-850 px-2.5">
        <Search size={13} className="text-zinc-500" aria-hidden />
        <input aria-label="Tema o nicho" className="min-w-0 flex-1 bg-transparent py-2 text-xs outline-none placeholder:text-zinc-600"
          value={term} onChange={e => { setTerm(e.target.value); setNiche('') }} placeholder="Tu nicho, tema o juego (vacío = populares del país)" />
      </div>
      <select aria-label="Idioma" className={control} value={language} onChange={e => setLanguage(e.target.value)}>
        {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select>
      <Segmented label="Periodo" value={period} options={PERIODS} onChange={setPeriod} />
      <button disabled={disabled || busy} className="rounded-lg bg-zinc-100 px-4 py-2 font-medium disabled:opacity-50">{busy ? 'Buscando…' : 'Buscar'}</button>
    </form>
    <p className="mt-2 text-zinc-500">
      {term.trim() || niche ? 'Videos de todo el mundo en el periodo elegido, ordenados por vistas antes de filtrar.' : 'Sin tema: los más populares ahora mismo en los principales mercados del mundo (el periodo no aplica).'}
    </p>
    {mode === 'channels' && <p className="mt-1 text-[11px] text-zinc-500">Para encontrar canales, elige un nicho o escribe un tema. Lee 100 videos y gasta unas 200 unidades de tu cuota diaria de YouTube.</p>}
    {error && <p role="alert" className="mt-2 text-red-400">{error}</p>}
    </>}

    {mode === 'videos' && rows && rows.length > 0 && <>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <select aria-label="Ordenar por" className={control} value={filters.sort} onChange={e => setFilter('sort', e.target.value as SortKey)}>
          {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)}
          className={`${control} flex items-center gap-1.5 hover:text-zinc-50`}>
          <SlidersHorizontal size={12} aria-hidden /> Filtros{activeFilters > 0 && <span className="rounded-full bg-accent-500 px-1.5 text-[10px] font-semibold text-zinc-900">{activeFilters}</span>}
        </button>
        {activeFilters > 0 && <button type="button" className="text-zinc-500 underline hover:text-zinc-300" onClick={() => setFilters(f => ({ ...DEFAULT_FILTERS, sort: f.sort }))}>Quitar filtros</button>}
        <span className="ml-auto text-zinc-500">{shown.length} de {rows.length} videos</span>
      </div>

      {showFilters && <div className="mt-2 grid grid-cols-2 gap-3 rounded-xl border border-surface-700 bg-surface-850 p-3 sm:grid-cols-4">
        <Field label="Formato"><Segmented label="Formato" value={filters.format} options={FORMATS} onChange={v => setFilter('format', v)} /></Field>
        <Field label="Tamaño del canal">
          <select className={control} value={filters.maxSubscribers} onChange={e => setFilter('maxSubscribers', Number(e.target.value))}>
            {CHANNEL_SIZES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label="Vistas mínimas">
          <select className={control} value={filters.minViews} onChange={e => setFilter('minViews', Number(e.target.value))}>
            {MIN_VIEWS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </Field>
        <Field label={`Puntaje viral mínimo: ${filters.minScore || 'todos'}`}>
          <input type="range" min={0} max={90} step={10} value={filters.minScore} onChange={e => setFilter('minScore', Number(e.target.value))} aria-label="Puntaje viral mínimo" />
        </Field>
        <label className="col-span-2 flex items-center gap-2 text-zinc-400 sm:col-span-4">
          <input type="checkbox" checked={filters.onlyReusable} onChange={e => setFilter('onlyReusable', e.target.checked)} />
          Solo reutilizables (Creative Commons, con crédito)
        </label>
        <p className="col-span-2 text-[11px] text-zinc-500 sm:col-span-4">
          Los canales pequeños con muchas vistas son la señal más clara de un tema que funciona: no dependen de una audiencia grande.
        </p>
      </div>}

      {(keywords.length > 0 || channels.length > 1) && <div className="mt-3 grid gap-3 rounded-xl border border-surface-700 bg-surface-850 p-3 sm:grid-cols-2">
        {keywords.length > 0 && <div>
          <p className="mb-1.5 text-[11px] text-zinc-500">Palabras que se repiten en el nicho · toca una para afinar</p>
          <div className="flex flex-wrap gap-1.5">
            {keywords.map(k => <button key={k.word} type="button" disabled={disabled || busy} onClick={() => refine(k.word)}
              className="rounded-full border border-surface-600 px-2.5 py-0.5 text-zinc-300 hover:border-accent-500/60 hover:text-zinc-50 disabled:opacity-50">
              {k.word} <span className="text-zinc-500">{k.count}</span>
            </button>)}
          </div>
        </div>}
        {channels.length > 1 && <div>
          <p className="mb-1.5 text-[11px] text-zinc-500">Canales que más aparecen</p>
          <ul className="space-y-1">
            {channels.map(c => <li key={c.channelId || c.channel} className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-zinc-200">{c.channel}</span>
              <span className="shrink-0 text-zinc-500">{c.videos} {c.videos === 1 ? 'video' : 'videos'}{c.subscribers !== null && ` · ${compact.format(c.subscribers)} susc.`}</span>
            </li>)}
          </ul>
        </div>}
      </div>}
    </>}

    {mode !== 'niches' && rows?.length === 0 && <p className="mt-3 text-zinc-400">No se encontraron videos. Prueba otro nicho, otro país o un periodo más largo.</p>}
    {mode === 'videos' && rows && rows.length > 0 && shown.length === 0 && <p className="mt-3 text-zinc-400">Ningún video cumple los filtros. Quita alguno para ver más resultados.</p>}

    {mode === 'videos' && <ul className="mt-3 max-h-[30rem] space-y-2 overflow-y-auto pr-1">{shown.map(video => {
      const score = viralScore(video)
      const ratio = outlierRatio(video)
      return <li key={video.id} className="flex gap-3 rounded-xl border border-surface-700 bg-surface-850 p-2.5">
        <a href={'https://www.youtube.com/watch?v=' + video.id} target="_blank" rel="noreferrer" className="relative block w-40 shrink-0 self-start" title="Abrir en YouTube">
          <img src={video.thumbnail} alt="" loading="lazy" className="aspect-video w-full rounded-lg object-cover" />
          {video.durationSec > 0 && <span className="absolute bottom-1 right-1 rounded bg-black/80 px-1 text-[10px] tabular-nums">{duration(video.durationSec)}</span>}
          {video.live && <span className="absolute left-1 top-1 rounded bg-red-600 px-1 text-[10px] font-semibold">EN VIVO</span>}
        </a>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-start gap-2">
            <strong className="line-clamp-2 flex-1 leading-snug">{video.title}</strong>
            <ScoreBadge score={score} />
          </div>
          <p className="truncate text-zinc-400">
            {video.channel}{video.subscribers !== null && ` · ${compact.format(video.subscribers)} suscriptores`} · {age(video.publishedAt)}
          </p>
          <p className="flex flex-wrap gap-x-3 gap-y-0.5">
            <Stat label="Vistas" value={compact.format(video.views)} />
            <Stat label="Vistas/h" value={compact.format(video.viewsPerHour)} />
            {video.likes !== null && <Stat label="Likes" value={compact.format(video.likes)} />}
            {video.comments !== null && <Stat label="Comentarios" value={compact.format(video.comments)} />}
            {video.engagement !== null && <Stat label="Interacción" value={`${(video.engagement * 100).toFixed(1)}%`} />}
            {ratio > 0 && <Stat label="Vistas/suscriptores" value={`${ratio.toFixed(1)}×`} />}
          </p>
          <div className="flex items-center gap-2 pt-0.5">
            {video.isShort && <span className="rounded bg-surface-700 px-1.5 py-0.5 text-[10px]">Short</span>}
            {video.reusable && <span className="rounded bg-emerald-900/60 px-1.5 py-0.5 text-[10px] text-emerald-300" title="Licencia Creative Commons: se puede reutilizar dando crédito">CC</span>}
            {ratio >= 3 && <span className="rounded bg-accent-500/15 px-1.5 py-0.5 text-[10px] text-accent-400" title="Tiene muchas más vistas que suscriptores">Supera a su canal</span>}
            <button disabled={disabled} className="ml-auto rounded-lg border border-surface-600 px-3 py-1 text-zinc-100 hover:bg-surface-700 disabled:opacity-50" onClick={() => onImport('https://www.youtube.com/watch?v=' + video.id)}>Importar</button>
          </div>
        </div>
      </li>
    })}</ul>}

    {mode === 'channels' && rows && rows.length > 0 && <EmergingChannels rows={rows} cap={channelCap} onCap={setChannelCap} disabled={disabled} onImport={onImport} />}
    {mode === 'niches' && <>
      <div className="mt-3"><select aria-label="Idioma" className={control} value={language} onChange={e => setLanguage(e.target.value)}>
        {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select></div>
      <TrendingNiches language={language} disabled={disabled} onPick={openTrend} />
    </>}
  </details>
}
