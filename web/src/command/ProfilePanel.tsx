import { useCallback, useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { message, type Json } from '../shared/http'
import type { Ctx } from './CommandApp'
import { command } from './api'
import { Confirm, Photo, Row } from './parts'
import { can, OP, pill, since, time, words } from './util'
import { MapBox } from './views'

export function ProfilePanel({ data, photos, act, busy, id, close }: Ctx & { id: string; close: () => void }) {
  const d = data.devices.find((x) => x.id === id), dispatcher = can(data.role, 'dispatcher'), admin = can(data.role, 'org_admin')
  const [full, setFull] = useState<Json | null>(null), [events, setEvents] = useState<Json[]>([]), [track, setTrack] = useState<Json | null>(null), [photo, setPhoto] = useState<Json | null>(null)
  const [err, setErr] = useState(''), [text, setText] = useState(''), [priority, setPriority] = useState('normal'), box = useRef<HTMLDivElement>(null)
  const get = useCallback(async (body: Json) => { try { return await command(body) } catch (e) { setErr(message(e)); return null } }, [])
  useEffect(() => {
    if (dispatcher) void get({ action: 'profile', device_id: id }).then(setFull)
    void get({ action: 'activity', device_id: id }).then((r) => setEvents(r?.activity || []))
  }, [dispatcher, get, id])
  useEffect(() => { const before = document.activeElement as HTMLElement | null; box.current?.focus(); return () => before?.focus() }, [])
  if (!d) return null
  const p = pill(d), a = data.assignments.find((x) => x.device_id === id), more = full?.device
  const showTrack = (mission?: string) => void get({ action: 'gps_track', device_id: id, mission_id: mission }).then(setTrack)
  return (
    <div className="cc-overlay" onClick={(e) => e.target === e.currentTarget && close()}>
      <div className="cc-drawer" role="dialog" aria-modal="true" aria-label={d.rescuer_name} tabIndex={-1} ref={box} onKeyDown={(e) => e.key === 'Escape' && close()}>
        <header><Photo name={d.rescuer_name} src={photos.get(id)} /><div><h2>{d.rescuer_name}</h2><span className={`cc-pill ${p.tone}`}>{p.text}</span></div><button type="button" className="cc-btn" aria-label="Close" onClick={close}><X /></button></header>
        {err && <div className="cc-error" role="alert">{err}</div>}
        <Row k="Phone" v={<a href={`tel:${d.phone}`}>{d.phone}</a>} /><Row k="Team" v={d.team_name} /><Row k="District" v={d.deployment_district} />
        {more && <><Row k="Blood group" v={more.blood_group} /><Row k="Emergency contact" v={<>{more.emergency_contact_name} <a href={`tel:${more.emergency_contact_phone}`}>{more.emergency_contact_phone}</a></>} /><Row k="Address" v={more.address} /></>}
        <Row k="Status" v={OP[d.operational_status]} /><Row k="Last safe" v={full ? time(more?.last_safe_at) : undefined} /><Row k="Last GPS" v={`${since(d.last_gps_at)}${d.last_accuracy != null ? `, ±${Math.round(d.last_accuracy)} m` : ''}`} /><Row k="Last online" v={since(d.last_seen_at)} /><Row k="Battery" v={d.battery != null ? `${d.battery}%` : ''} /><Row k="Assignment" v={a && [a.incident_name, a.area, a.task].filter(Boolean).join(', ')} />
        {d.last_lat != null && <><MapBox devices={[d]} track={track?.points} /><div className="cc-actions"><button type="button" className="cc-btn" onClick={() => showTrack(d.active_mission_id || undefined)}>Show GPS history</button>{track && <span>{track.points.length} points{track.truncated && ', oldest left out'}</span>}</div></>}
        {dispatcher && d.approval_status === 'approved' && d.active && <>
          <h3>Send a message</h3><textarea aria-label="Message" value={text} maxLength={3000} onChange={(e) => setText(e.target.value)} />
          <div className="cc-actions"><select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value)}><option value="normal">Normal</option><option value="urgent">Urgent, needs acknowledgement</option><option value="emergency">Emergency, needs acknowledgement</option></select><button type="button" className="cc-primary" disabled={busy || !text.trim()} onClick={() => void act({ action: 'send_message', device_id: id, message: text, priority }, 'Message stored for delivery.').then((r) => r && setText(''))}>Send</button></div>
          <h3>Set status</h3><div className="cc-actions">{(['available', 'en_route', 'on_mission', 'returning', 'off_duty'] as const).map((s) => <Confirm key={s} danger={false} disabled={busy || s === d.operational_status} label={OP[s]} question={`Set to ${OP[s]}?`} onYes={() => void act({ action: 'set_operational_status', device_id: id, status: s })} />)}</div></>}
        {admin && <><h3>Access</h3><div className="cc-actions">
          {d.approval_status !== 'approved' && <button type="button" className="cc-primary" disabled={busy} onClick={() => void act({ action: 'set_approval', device_id: id, status: 'approved' }, 'Approved.')}>Approve</button>}
          {d.approval_status === 'approved' && <Confirm danger={false} disabled={busy} label="Put on hold" question="Stop this person's access for now?" onYes={() => void act({ action: 'set_approval', device_id: id, status: 'hold' })} />}
          {d.approval_status !== 'revoked' && <Confirm disabled={busy} label="Remove access" question="Sign this person out and remove access? History stays." onYes={() => void act({ action: 'set_approval', device_id: id, status: 'revoked' }, 'Access removed.')} />}
          <select aria-label="Move to team" disabled={busy} value={d.team_id || ''} onChange={(e) => void act({ action: 'move_team', device_id: id, team_id: e.target.value }, 'Team changed.')}>{data.teams.filter((t) => !t.archived_at || t.id === d.team_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div></>}
        {full && <><h3>Missions</h3>{full.missions.slice(0, 10).map((m: Json) => <Row key={m.id} k={`${time(m.started_at)} to ${m.ended_at ? time(m.ended_at) : 'now'}`} v={<button type="button" className="cc-link" onClick={() => showTrack(m.id)}>Track</button>} />)}
          {full.reports.length > 0 && <h3>Mission reports</h3>}{full.reports.map((r: Json) => <p key={r.id}><small>{time(r.reported_at)}</small><br />{r.report_text}</p>)}
          {full.photos.length > 0 && <h3>Photos</h3>}{full.photos.map((x: Json) => <Row key={x.id} k={`${time(x.captured_at)} ${x.caption || ''}`} v={<button type="button" className="cc-link" onClick={() => void get({ action: 'photo', photo_id: x.id }).then((r) => setPhoto(r?.photo))}>Show</button>} />)}{photo && <img className="cc-evidence" src={photo.photo_data_url} alt={photo.caption || 'Mission photo'} />}</>}
        <h3>Activity</h3>{events.slice(0, 40).map((e) => <Row key={e.id} k={time(e.created_at)} v={e.message || words(e.event_type)} />)}
      </div>
    </div>
  )
}
