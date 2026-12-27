import { useEffect, useRef, useState, type ReactNode } from 'react'
import { changeCustom, keepTrying, listen, loadCustom, read } from '../api/engine'
import { t } from '../i18n'
import { Icon } from '../ui/Icon'
import { Switch } from '../ui/Switch'
import { NetworkHistory, appUsage, cpuPower, readUtilization, type Cpu, type Disk, type Memory, type Network, type UsageRow, type UsbDisk } from './stats'
import { cannotSave } from './settings'
import { appPicture } from './useApps'
import { formatClock } from './clock'

export const WIDGETS = [{ name: 'clock', title: 'Clock' }, { name: 'cpu', title: 'System Status' }, { name: 'disks', title: 'Storage Status' }, { name: 'network', title: 'Network Status' }]

type SavedWidget = { name: string; show: boolean }
const hiddenIn = (saved: unknown) => new Set((Array.isArray(saved) ? (saved as SavedWidget[]) : []).filter((w) => !w.show).map((w) => w.name))

export function useWidgetChoices() {
  const [hidden, setHidden] = useState<Set<string>>(new Set()), changes = useRef(0)
  useEffect(() => keepTrying(async () => {
    const at = changes.current, saved = await loadCustom('widgets_config')
    if (at === changes.current) setHidden(hiddenIn(saved))
  }), [])
  async function toggle(name: string, show: boolean) {
    const change = ++changes.current
    const set = (on: boolean) => setHidden((old) => { const next = new Set(old); if (on) next.delete(name); else next.add(name); return next })
    set(show)
    try {
      const saved = await changeCustom('widgets_config', (now) => {
        const old: SavedWidget[] = Array.isArray(now) ? now : []
        const all = [...old, ...WIDGETS.filter((w) => !old.some((o) => o.name === w.name)).map((w) => ({ name: w.name, show: true }))]
        return all.map((w) => (w.name === name ? { ...w, show } : w))
      })
      if (change === changes.current) setHidden(hiddenIn(saved))
    } catch { set(!show); cannotSave(t('Widgets Settings')) }
  }
  return { hidden, toggle }
}
export type WidgetChoices = ReturnType<typeof useWidgetChoices>

export function WidgetSwitches({ choices }: { choices: WidgetChoices }) {
  return <>{WIDGETS.map((w) => <Switch key={w.name} label={t(w.title)} checked={!choices.hidden.has(w.name)} onChange={(on) => void choices.toggle(w.name, on)} />)}</>
}

export interface Live { cpu?: Cpu; memory?: Memory; disk?: Disk; usb: UsbDisk[]; networks: Network[]; watts?: number; history: NetworkHistory }

export function useLive() {
  const [live, setLive] = useState<Live>(() => ({ usb: [], networks: [], history: new NetworkHistory() }))
  useEffect(() => {
    const take = (raw: Record<string, unknown>) => {
      const now = readUtilization(raw)
      setLive((old) => {
        const next = { ...old }
        if (now.networks) { old.history.add(now.networks); next.networks = now.networks }
        if (now.cpu) { next.cpu = now.cpu; next.watts = cpuPower(old.cpu, now.cpu) }
        if (now.memory) next.memory = now.memory
        if (now.disk) next.disk = now.disk
        if (now.usb) next.usb = now.usb
        return next
      })
    }
    void read('/v1/sys/utilization').then((data) => data && take(data)).catch(() => {})
    return listen('casaos:system:utilization', take)
  }, [])
  return live
}

export function size(bytes: number) {
  if (!(bytes > 0)) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'], i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)))
  const value = bytes / 1024 ** i
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, '')} ${units[i]}`
}
const speed = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB/s` : `${Math.round(bytes / 1024)} KB/s`)
const Bar = ({ value }: { value: number }) => <div className={value > 90 ? 'bar high' : 'bar'}><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, value / 100))})` }} /></div>

export function Clock({ beside }: { beside?: ReactNode }) {
  const [now, setNow] = useState(() => new Date()), [twelve, setTwelve] = useState(() => localStorage.getItem('homeos_clock') === '12')
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(timer) }, [])
  return (
    <div className="clock">
      <div className="clock-row"><button data-testid="clock" title="Switch between 12 and 24 hours" onClick={() => { localStorage.setItem('homeos_clock', twelve ? '24' : '12'); setTwelve(!twelve) }}>{formatClock(now, twelve)}</button>{beside}</div>
      <div>{new Intl.DateTimeFormat(document.documentElement.lang || 'en', { weekday: 'long', day: 'numeric', month: 'long' }).format(now)}</div>
    </div>
  )
}

export function StatusWidget({ live, onUsage }: { live: Live; onUsage: (from: Element) => void }) {
  const [fahrenheit, setFahrenheit] = useState(() => localStorage.getItem('temperatureFormat') === '°F')
  const { cpu, memory, watts } = live
  const degrees = cpu?.temperature ? (fahrenheit ? `${Math.round(cpu.temperature * 1.8 + 32)}°F` : `${Math.round(cpu.temperature)}°C`) : ''
  return (
    <section className="widget glass" data-testid="widget-status" aria-label={t('System Status')}>
      <div className="widget-head"><h2>{t('System Status')}</h2><button className="round" aria-label="Usage by app" onClick={(e) => onUsage(e.currentTarget)}><Icon name="chart" /></button></div>
      <div className="gauges">
        <div><b>{Math.round(cpu?.percent ?? 0)}%</b><span>{t('CPU')} {watts !== undefined && `${watts.toFixed(1)}W `}
          {degrees && <button title="Switch between Celsius and Fahrenheit" onClick={() => { localStorage.setItem('temperatureFormat', fahrenheit ? '°C' : '°F'); setFahrenheit(!fahrenheit) }}>{degrees}</button>}</span><Bar value={cpu?.percent ?? 0} /></div>
        <div><b>{Math.round(memory?.usedPercent ?? 0)}%</b><span>{t('RAM')} {memory?.total ? size(memory.total) : ''}</span><Bar value={memory?.usedPercent ?? 0} /></div>
      </div>
    </section>
  )
}

export function StorageWidget({ live, onUsb, onDrives }: { live: Live; onUsb: (from: Element) => void; onDrives?: (from: Element) => void }) {
  const { disk, usb } = live, used = disk?.size ? Math.round(100 - (disk.avail / disk.size) * 100) : 0
  return (
    <section className="widget glass" data-testid="widget-storage" aria-label={t('Storage')}>
      <div className="widget-head"><h2>{t('Storage')}</h2><span>
        {usb.length > 0 && <button className="round" aria-label="USB drives" onClick={(e) => onUsb(e.currentTarget)}><Icon name="usb" /></button>}
        {onDrives && <button className="round" aria-label="Drives" onClick={(e) => onDrives(e.currentTarget)}><Icon name="drive" /></button>}</span></div>
      {disk && <><div className="disk"><img src={`${import.meta.env.BASE_URL}icons/storage.svg`} alt="" /><div>
        <span className={disk.health ? 'good' : 'bad'}>{t(disk.health ? 'Healthy' : 'Damage')}</span>
        <small>{t('Used')}: {size(disk.used)}<br />{t('Total')}: {size(disk.size)}</small></div></div><Bar value={used} /></>}
    </section>
  )
}

export function NetworkWidget({ live }: { live: Live }) {
  const [chosen, setChosen] = useState(() => Number(localStorage.getItem('networkId')) || 0)
  const index = chosen < live.networks.length ? chosen : 0, name = live.networks[index]?.name ?? ''
  const points = live.history.points(name), now = live.history.latest(name)
  const top = Math.max(10_240, ...points.flatMap((p) => [p.up, p.down])) * 1.1
  const line = (key: 'up' | 'down') => points.map((p, i) => `${i ? 'L' : 'M'}${100 - (points.length - 1 - i) * (100 / 59)} ${40 - (p[key] / top) * 38}`).join('')
  return (
    <section className="widget glass" data-testid="widget-network" aria-label={t('Network Status')}>
      <div className="widget-head"><h2>{t('Network Status')}</h2>
        {live.networks.length > 0 && <select aria-label="Network interface" value={index} onChange={(e) => { localStorage.setItem('networkId', e.target.value); setChosen(Number(e.target.value)) }}>{live.networks.map((n, i) => <option key={n.name} value={i}>{n.name}</option>)}</select>}</div>
      <svg className="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
        {points.length > 1 && <><path className="fill" d={`${line('down')}L100 40L${100 - (points.length - 1) * (100 / 59)} 40Z`} /><path className="down" d={line('down')} /><path className="up" d={line('up')} /></>}</svg>
      <div className="rates"><span><i className="key down" />{t('Down')} {speed(now.down)}</span><span><i className="key up" />{t('Up')} {speed(now.up)}</span></div>
    </section>
  )
}

export function UsagePanel() {
  const [rows, setRows] = useState<{ cpu: UsageRow[]; memory: UsageRow[] }>(), [failed, setFailed] = useState(false)
  useEffect(() => {
    let timer = 0, on = true
    const next = async () => {
      try { const data = await read('/v1/container/usage'); if (on) { setRows(appUsage((data ?? []).map((r: any) => ({ ...r, icon: appPicture(String(r.icon ?? '')) })))); setFailed(false) } } catch { if (on) setFailed(true) }
      if (on) timer = window.setTimeout(next, 1000)
    }
    void next()
    return () => { on = false; clearTimeout(timer) }
  }, [])
  if (!rows) return <p className="quiet">{failed ? 'Usage is not available right now.' : 'Measuring…'}</p>
  const list = (title: string, items: UsageRow[], show: (v: number) => string) => <section><h3>{title}</h3>{items.map((r, i) => <div className="usage" key={r.title + i}><img src={r.icon || `${import.meta.env.BASE_URL}icons/default.svg`} alt="" /><span>{r.title}</span><b>{show(r.usage)}</b></div>)}{!items.length && <p className="quiet">No apps are running.</p>}</section>
  return <div className="columns">{list(t('CPU'), rows.cpu, (v) => `${v}%`)}{list(t('RAM'), rows.memory, size)}</div>
}
