import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bell, ClipboardList, FileText, LayoutGrid, LogOut, Map as MapIcon, Menu, MessageCircle, RefreshCw, Settings as Gear, Siren, Users, UsersRound } from 'lucide-react'
import './command.css'
import { configured, HttpError, message, type Json } from '../shared/http'
import type { CommandSnapshot } from '../shared/types'
import { command, logout, session, sessionFromLink } from './api'
import { Login, Mfa, NewPassword } from './Login'
import { alarm, soundReady, time, unlockSound } from './util'
import { AllRescuers, AllTeams, Alerts, Incidents, MapView, Messages, Reports, TeamDetails } from './views'
import { ProfilePanel } from './ProfilePanel'
import { Settings } from './Settings'

export type View = 'teams' | 'rescuers' | 'team' | 'incidents' | 'map' | 'messages' | 'reports' | 'alerts' | 'settings'
export interface Ctx {
  data: CommandSnapshot
  photos: Map<string, string>
  /** Runs a change, then loads the new state. Returns the answer, or null when it failed and the error is on screen. */
  act: (body: Json, done?: string) => Promise<Json | null>
  busy: boolean
  open: (deviceId: string) => void
  go: (v: View, teamId?: string) => void
}
type Stage = 'login' | 'set_password' | 'mfa' | 'ready'

export default function CommandApp() {
  const [note, setNote] = useState('')
  const [stage, setStage] = useState<Stage>(() => {
    const link = sessionFromLink()
    return link === 'set_password' ? link : session() ? 'ready' : 'login'
  })
  if (!configured) return <div className="cc-auth"><section>This page has no server address.</section></div>
  if (stage === 'set_password') return <NewPassword ready={() => setStage('ready')} />
  if (stage === 'login') return <Login note={note} ready={() => { unlockSound(); setNote(''); setStage('ready') }} />
  if (stage === 'mfa') return <Mfa ready={() => setStage('ready')} cancel={() => setStage('login')} />
  return <Dashboard leave={(why, to = 'login') => { setNote(why); setStage(to) }} />
}

function Dashboard({ leave }: { leave: (why: string, to?: Stage) => void }) {
  const [data, setData] = useState<CommandSnapshot | null>(null), [photos, setPhotos] = useState(new Map<string, string>())
  const [loadedAt, setLoadedAt] = useState(0), [stale, setStale] = useState(''), [error, setError] = useState(''), [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false), [loading, setLoading] = useState(false), [menu, setMenu] = useState(false)
  const [view, setView] = useState<View>('teams'), [team, setTeam] = useState(''), [device, setDevice] = useState<string | null>(null)
  const [, tick] = useState(0)
  const known = useRef<Set<string> | null>(null), running = useRef<Promise<void> | null>(null), out = useRef(leave)
  out.current = leave

  const failed = useCallback((e: unknown) => {
    if (e instanceof HttpError && e.status === 401) out.current('Your session ended. Sign in again.')
    else if (e instanceof HttpError && e.code === 'mfa_required') out.current('', 'mfa')
    else if (e instanceof HttpError && e.code === 'no_access') { void logout(); out.current(e.message) }
    else return message(e)
    return ''
  }, [])
  const load = useCallback((): Promise<void> => {
    running.current ??= (async () => {
      setLoading(true)
      try {
        const d = await command<CommandSnapshot>({ action: 'snapshot' })
        setData(d); setLoadedAt(Date.now()); setStale('')
      } catch (e) { setStale(failed(e)) } finally { setLoading(false); running.current = null }
    })()
    return running.current
  }, [failed])
  const loadPhotos = useCallback(() => command({ action: 'photos' }).then((d) => setPhotos(new Map(d.photos.map((p: Json) => [p.id, p.photo]))), () => {}), [])

  const raised = useMemo(() => (data?.sos_events || []).filter((e) => e.status === 'raised'), [data])
  const urgent = raised.length > 0
  useEffect(() => { void load(); void loadPhotos() }, [load, loadPhotos])
  useEffect(() => {
    const poll = setInterval(() => void load(), urgent ? 10_000 : 20_000), pics = setInterval(() => void loadPhotos(), 900_000), clock = setInterval(() => tick((n) => n + 1), 5000)
    return () => { clearInterval(poll); clearInterval(pics); clearInterval(clock) }
  }, [load, loadPhotos, urgent])
  // Sounds for each new SOS, and again every 15 seconds until someone acknowledges it.
  useEffect(() => {
    document.title = urgent ? `(${raised.length}) SOS | Rescue Command` : 'Rescue Command'
    if (!data) return
    if (raised.some((e) => !known.current?.has(e.id))) alarm()
    known.current = new Set(raised.map((e) => e.id))
    if (!urgent) return
    const id = setInterval(alarm, 15_000)
    return () => clearInterval(id)
  }, [data, raised, urgent])

  const act = useCallback(async (body: Json, done?: string) => {
    setBusy(true); setError(''); setOk('')
    try { const d = await command(body); await running.current; await load(); if (done) setOk(done); return d } catch (e) { setError(failed(e)); return null } finally { setBusy(false) }
  }, [failed, load])

  const age = loadedAt ? Math.round((Date.now() - loadedAt) / 1000) : 0
  const go = (v: View, id = '') => { setView(v); setTeam(id); setMenu(false); setOk(''); setError(''); scrollTo(0, 0) }
  const nav = (v: View, icon: React.ReactNode, text: string, count = 0, loud = false) =>
    <button type="button" className={`cc-nav ${view === v ? 'active' : ''}`} aria-current={view === v ? 'page' : undefined} onClick={() => go(v)}>{icon}{text}{count > 0 && <em className={loud ? 'loud' : ''}>{count}</em>}</button>
  const ctx: Ctx | null = data && { data, photos, act, busy, open: setDevice, go }
  const overdue = data?.devices.filter((d) => d.safety_status === 'safe_overdue').length || 0, pending = data?.devices.filter((d) => d.active && d.approval_status === 'pending').length || 0
  const onMission = data?.devices.filter((d) => d.active_mission_id) || []
  const status = (label: string, good: boolean | null, text: string) => <div><span>{label}</span><b className={good === null ? '' : good ? 'good' : 'bad'}>{text}</b></div>

  return (
    <div className="cc">
      <header className="cc-top">
        <button type="button" className="cc-menu" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Menu /></button>
        <div className="cc-logo">NS</div><div className="cc-title"><b>Command Center</b><span>{data?.organization.name || 'Nepal Scouts'}</span></div>
        <div className="cc-updated">Last Updated<b className={stale || age > 60 ? 'bad' : ''}>{loadedAt ? time(new Date(loadedAt).toISOString()) : '—'}</b></div>
        <button type="button" className="cc-round" aria-label="Refresh" disabled={loading} onClick={() => { unlockSound(); void load() }}><RefreshCw className={loading ? 'spin' : ''} /></button>
        <button type="button" className="cc-round" aria-label="Sign out" onClick={() => void logout().then(() => leave(''))}><LogOut /></button>
      </header>
      {urgent && <div role="alert" className="cc-sosbar"><button type="button" onClick={() => { unlockSound(); go('alerts') }}><Siren /> {raised.length === 1 ? '1 SOS is' : `${raised.length} SOS alerts are`} waiting for acknowledgement. Open{!soundReady() && ' (click for sound)'}</button></div>}
      <div className="cc-shell">
        <aside className={menu ? 'open' : ''}>
          <button type="button" className={`cc-all ${view === 'teams' ? 'active' : ''}`} onClick={() => go('teams')}><LayoutGrid /> All Teams</button>
          <h2>Rescuer Menu</h2>
          {nav('rescuers', <Users />, 'All Rescuer Details', pending)}{nav('team', <UsersRound />, 'Team Details')}{nav('incidents', <ClipboardList />, 'Incidents', data?.incidents.filter((i) => i.status !== 'closed').length)}{nav('map', <MapIcon />, 'Live Map')}
          {nav('messages', <MessageCircle />, 'Messages')}{nav('reports', <FileText />, 'Reports', data?.case_reports.filter((r) => r.status === 'new').length)}{nav('alerts', <Bell />, 'Alerts', (data?.sos_events.length || 0) + overdue, true)}{nav('settings', <Gear />, 'Settings')}
          <div className="cc-system"><h3>System Status</h3>
            {status('Server', !stale, stale ? 'No connection' : 'Connected')}
            {status('GPS on missions', onMission.length ? onMission.some((d) => d.tracking_health === 'LIVE') : null, onMission.length ? `${onMission.filter((d) => d.tracking_health === 'LIVE').length} of ${onMission.length} live` : 'No missions')}
            {status('Alarm sound', soundReady(), soundReady() ? 'On' : 'Click the page')}
          </div>
        </aside>
        <main onClick={unlockSound}>
          {stale && <div className="cc-error" role="alert">{stale}. {loadedAt ? `This page shows the state from ${age} seconds ago.` : ''}</div>}
          {error && <div className="cc-error" role="alert">{error}</div>}{ok && <div className="cc-ok" role="status">{ok}</div>}
          {!ctx ? <p>Loading…</p> : {
            teams: <AllTeams {...ctx} />, rescuers: <AllRescuers {...ctx} />, team: <TeamDetails {...ctx} teamId={team} />, incidents: <Incidents {...ctx} />, map: <MapView {...ctx} />,
            messages: <Messages {...ctx} />, reports: <Reports {...ctx} />, alerts: <Alerts {...ctx} />, settings: <Settings {...ctx} />,
          }[view]}
        </main>
      </div>
      {ctx && device && <ProfilePanel key={device} {...ctx} id={device} close={() => setDevice(null)} />}
    </div>
  )
}
