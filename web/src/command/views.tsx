import { lazy, Suspense, useMemo, useState } from 'react'
import { Archive, ChevronDown, ChevronUp, Copy, Download, MoreVertical, Plus } from 'lucide-react'
import type { CommandDevice, SosEvent, Team } from '../shared/types'
import type { Ctx } from './CommandApp'
import { command } from './api'
import { message, type Json } from '../shared/http'
import { Confirm, Panel, Photo, Row, useFields } from './parts'
import { active, can, COLORS, download, OP, pill, since, time, words } from './util'

const CommandMap = lazy(() => import('./CommandMap'))
export const MapBox = (p: React.ComponentProps<typeof CommandMap>) => <Suspense fallback={<div className="cc-map">Loading map…</div>}><CommandMap {...p} /></Suspense>
const live = (d: CommandDevice) => d.active && d.approval_status !== 'revoked'

function Stats({ data }: Ctx) {
  const d = data.devices.filter(live), n = (t: string, v: number, c = '') => <div className="cc-stat"><small>{t}</small><strong className={c}>{v}</strong></div>
  return <section className="cc-stats">{n('Total Rescuers', d.length)}{n('Online', d.filter((x) => x.online).length, 'green')}{n('In Mission', d.filter(active).length, 'orange')}{n('Safe', d.filter((x) => active(x) && x.safety_status === 'safe_confirmed').length, 'blue')}{n('SOS', d.filter((x) => x.sos).length, 'red')}</section>
}

function Card({ d, ctx }: { d: CommandDevice; ctx: Ctx }) {
  const p = pill(d), blink = d.tracking_health === 'LIVE'
  return (
    <button type="button" className={`cc-member ${d.sos ? 'sos' : ''}`} onClick={() => ctx.open(d.id)} aria-label={`${d.rescuer_name}, ${p.text}`}>
      <Photo name={d.rescuer_name} src={ctx.photos.get(d.id)} />
      <span className="who"><b>{d.rescuer_name}</b><i className={d.online ? 'on' : ''}>● {d.online ? 'ONLINE' : 'OFFLINE'}</i><small>{d.last_gps_at ? `GPS ${since(d.last_gps_at)}` : 'No GPS yet'}</small></span>
      <span className={`cc-pin ${d.last_lat == null ? 'none' : ''} ${blink ? 'blink' : ''} ${d.tracking_health.toLowerCase()}`} aria-hidden="true"><i /></span>
      <span className={`cc-pill ${p.tone}`}>{p.text}</span><MoreVertical className="more" aria-hidden="true" />
    </button>
  )
}

export function AllTeams(ctx: Ctx) {
  const { data, act, busy, go } = ctx
  const [shut, setShut] = useState<Set<string>>(new Set()), [name, setName] = useState('')
  const teams = data.teams.filter((t) => !t.archived_at)
  const rank = (d: CommandDevice) => (d.sos ? 0 : d.safety_status === 'safe_overdue' ? 1 : active(d) ? 2 : d.approval_status === 'pending' ? 3 : 4)
  return (
    <>
      <Stats {...ctx} />
      {teams.map((t, i) => {
        const members = data.devices.filter((d) => d.team_id === t.id && live(d)).sort((a, b) => rank(a) - rank(b) || a.rescuer_name.localeCompare(b.rescuer_name)), closed = shut.has(t.id)
        return (
          <section className="cc-team" key={t.id}>
            <header style={{ background: COLORS[i % COLORS.length] }}><b>{t.name}</b><span>{members.length} Members</span>
              <div><button type="button" aria-label={closed ? `Show ${t.name}` : `Hide ${t.name}`} aria-expanded={!closed} onClick={() => { const n = new Set(shut); if (closed) n.delete(t.id); else n.add(t.id); setShut(n) }}>{closed ? <ChevronDown /> : <ChevronUp />}</button>
                <button type="button" aria-label={`Manage ${t.name}`} onClick={() => go('team', t.id)}><Plus /></button></div></header>
            {!closed && <div className="cc-members">{members.map((d) => <Card key={d.id} d={d} ctx={ctx} />)}{!members.length && <p className="cc-muted">No members yet.</p>}</div>}
          </section>
        )
      })}
      {!teams.length && <p>No teams yet.</p>}
      {can(data.role, 'org_admin') && <form className="cc-inline" onSubmit={(e) => { e.preventDefault(); void act({ action: 'create_team_auto', name }, `Team ${name} created. Its code is in Team Details.`).then((r) => r && setName('')) }}>
        <input aria-label="New team name" placeholder="New team name" value={name} minLength={2} required onChange={(e) => setName(e.target.value)} /><button className="cc-primary" disabled={busy}><Plus /> Add team</button></form>}
    </>
  )
}

export function AllRescuers(ctx: Ctx) {
  const { data, act, busy, open } = ctx
  const [q, setQ] = useState(''), [show, setShow] = useState('active')
  const rows = useMemo(() => data.devices.filter((d) => (show === 'revoked' ? !live(d) : show === 'pending' ? d.active && d.approval_status === 'pending' : show === 'mission' ? active(d) : live(d)))
    .filter((d) => `${d.rescuer_name} ${d.phone} ${d.team_name} ${d.deployment_district}`.toLowerCase().includes(q.toLowerCase())).sort((a, b) => a.rescuer_name.localeCompare(b.rescuer_name)), [data, q, show])
  const pending = data.devices.filter((d) => d.active && d.approval_status === 'pending')
  return (
    <Panel title="All Rescuer Details">
      {pending.length > 0 && show !== 'pending' && <div className="cc-note">{pending.length} waiting for approval. <button type="button" className="cc-link" onClick={() => setShow('pending')}>Show them</button></div>}
      <div className="cc-filter"><input aria-label="Search" placeholder="Search name, phone, team, district" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value)}><option value="active">All current</option><option value="pending">Waiting for approval</option><option value="mission">In mission</option><option value="revoked">Removed</option></select></div>
      <div className="cc-table"><table><thead><tr><th>Name</th><th>Team</th><th>Phone</th><th>Status</th><th>Last GPS</th><th>Last online</th><th /></tr></thead><tbody>
        {rows.map((d) => { const p = pill(d); return <tr key={d.id}><td><button type="button" className="cc-link" onClick={() => open(d.id)}>{d.rescuer_name}</button></td><td>{d.team_name}</td><td><a href={`tel:${d.phone}`}>{d.phone}</a></td><td><span className={`cc-pill ${p.tone}`}>{p.text}</span></td><td>{since(d.last_gps_at)}</td><td>{since(d.last_seen_at)}</td>
          <td>{d.approval_status === 'pending' && d.active && can(data.role, 'org_admin') && <button type="button" className="cc-primary" disabled={busy} onClick={() => void act({ action: 'set_approval', device_id: d.id, status: 'approved' }, `${d.rescuer_name} approved.`)}>Approve</button>}</td></tr> })}
      </tbody></table>{!rows.length && <p className="cc-muted">Nobody matches.</p>}</div>
    </Panel>
  )
}

export function TeamDetails(ctx: Ctx & { teamId: string }) {
  const [id, setId] = useState(ctx.teamId || ctx.data.teams.find((t) => !t.archived_at)?.id || '')
  const team = ctx.data.teams.find((t) => t.id === id)
  return (
    <>
      <div className="cc-filter"><select aria-label="Team" value={id} onChange={(e) => setId(e.target.value)}>{ctx.data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}{t.archived_at ? ' (archived)' : ''}</option>)}</select></div>
      {team ? <TeamBox key={team.id} {...ctx} team={team} /> : <p>No teams yet.</p>}
    </>
  )
}
function TeamBox({ data, act, busy, open, team }: Ctx & { team: Team }) {
  const admin = can(data.role, 'org_admin'), members = data.devices.filter((d) => d.team_id === team.id && live(d))
  const [name, setName] = useState(team.name), [copied, setCopied] = useState('')
  const link = `${location.origin}/rescuer?team_code=${encodeURIComponent(team.join_code_display || '')}`
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text).then(() => setCopied(`${what} copied.`), () => setCopied('The browser did not allow copying.'))
  return (
    <>
      <Panel title={team.name} tools={can(data.role, 'incident_commander') && <button type="button" className="cc-btn" disabled={busy} onClick={() => void act({ action: 'export', kind: 'rescuers', team_id: team.id }).then((r) => r && download(r.filename, r.csv))}><Download /> Export</button>}>
        <Row k="Members" v={String(members.length)} /><Row k="Leader" v={team.leader_name} />
        <Row k="Team code" v={team.join_code_display ? <code>{team.join_code_display}</code> : 'Off'} />{team.join_code_expires_at && <Row k="Code ends" v={time(team.join_code_expires_at)} />}
        {team.join_code_display && <div className="cc-actions"><button type="button" className="cc-btn" onClick={() => copy(team.join_code_display!, 'Code')}><Copy /> Copy Code</button><button type="button" className="cc-btn" onClick={() => copy(link, 'Registration link')}><Copy /> Copy registration link</button>{copied && <span role="status">{copied}</span>}</div>}
        {admin && <>
          <form className="cc-inline" onSubmit={(e) => { e.preventDefault(); void act({ action: 'rename_team', team_id: team.id, name }, 'Team renamed.') }}><input aria-label="Team name" value={name} minLength={2} required onChange={(e) => setName(e.target.value)} /><button className="cc-btn" disabled={busy || name === team.name}>Rename</button></form>
          <div className="cc-actions">
            <Confirm danger={false} disabled={busy} label={team.join_code_display ? 'New code' : 'Turn on code'} question="Create a new code? The old one stops working." onYes={() => void act({ action: 'rotate_team_code', team_id: team.id }, 'New code created.')} />
            {team.join_code_display && <Confirm danger={false} disabled={busy} label="Turn off code" question="Stop new registrations for this team?" onYes={() => void act({ action: 'disable_team_code', team_id: team.id }, 'Code turned off.')} />}
            {team.archived_at ? <button type="button" className="cc-btn" disabled={busy} onClick={() => void act({ action: 'archive_team', team_id: team.id, archive: false }, 'Team restored.')}>Restore team</button>
              : <Confirm disabled={busy} label={<><Archive /> Archive team</>} question={`Archive ${team.name}? Its history stays.`} onYes={() => void act({ action: 'archive_team', team_id: team.id }, 'Team archived.')} />}
          </div></>}
      </Panel>
      <Panel title="Members"><div className="cc-table"><table><tbody>{members.map((d) => <tr key={d.id}><td><button type="button" className="cc-link" onClick={() => open(d.id)}>{d.rescuer_name}</button></td><td><span className={`cc-pill ${pill(d).tone}`}>{pill(d).text}</span></td>
        <td>{team.leader_device_id === d.id ? <>Leader {admin && <button type="button" className="cc-link" disabled={busy} onClick={() => void act({ action: 'set_leader', team_id: team.id, make: false })}>Remove as leader</button>}</> : admin && d.approval_status === 'approved' && <button type="button" className="cc-link" disabled={busy} onClick={() => void act({ action: 'set_leader', team_id: team.id, device_id: d.id }, `${d.rescuer_name} leads ${team.name}.`)}>Make leader</button>}</td></tr>)}</tbody></table></div></Panel>
    </>
  )
}

function SosCard({ e, ctx }: { e: SosEvent; ctx: Ctx }) {
  const { data, act, busy, open } = ctx, d = data.devices.find((x) => x.id === e.device_id), [note, setNote] = useState('')
  return (
    <article className={`cc-sos ${e.status} ${e.escalated ? 'escalated' : ''}`}>
      <header><b>{e.status === 'raised' ? 'SOS: ACKNOWLEDGE NOW' : 'SOS ACKNOWLEDGED'}</b>{e.escalated && <em>WAITING OVER 90 SECONDS</em>}{e.verified === false && <em>NOT AN APPROVED RESCUER</em>}</header>
      <h3>{d ? <button type="button" className="cc-link" onClick={() => open(d.id)}>{d.rescuer_name}</button> : 'Rescuer'}</h3>
      <Row k="Phone" v={d && <a href={`tel:${d.phone}`}>{d.phone}</a>} /><Row k="Team" v={d?.team_name} /><Row k="Raised" v={`${time(e.raised_at)} (${since(e.raised_at)})`} />
      <Row k="Position when pressed" v={e.latitude != null ? <a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${e.latitude}&mlon=${e.longitude}#map=16/${e.latitude}/${e.longitude}`}>{e.latitude.toFixed(5)}, {e.longitude?.toFixed(5)}</a> : 'Unknown'} />
      {e.payload?.position_is_last_known && e.latitude != null && <p className="cc-note">This is an older known position. The phone sent none with the SOS.</p>}
      <Row k="Newest position" v={d?.last_lat != null ? `${d.last_lat.toFixed(5)}, ${d.last_long?.toFixed(5)} (${since(d.last_gps_at)})` : 'Unknown'} /><Row k="Last online" v={since(d?.last_seen_at)} /><Row k="Battery" v={d?.battery != null ? `${d.battery}%` : ''} />
      {e.status === 'raised' && can(data.role, 'dispatcher') && <button type="button" className="cc-danger big" disabled={busy} onClick={() => void act({ action: 'ack_sos', sos_event_id: e.id }, 'Acknowledged. The rescuer sees this in the app.')}>Acknowledge SOS</button>}
      {can(data.role, 'incident_commander') && <form className="cc-inline" onSubmit={(x) => { x.preventDefault(); void act({ action: 'resolve_sos', sos_event_id: e.id, note }, 'SOS closed.') }}><input aria-label="How it was resolved" placeholder="How was it resolved?" value={note} minLength={3} required onChange={(x) => setNote(x.target.value)} /><button className="cc-btn" disabled={busy}>Close SOS</button></form>}
    </article>
  )
}
export function Alerts(ctx: Ctx) {
  const { data, open, act, busy } = ctx, late = data.devices.filter((d) => d.safety_status === 'safe_overdue' || d.safety_status === 'safe_due'), lost = data.devices.filter((d) => d.tracking_lost && active(d))
  const [old, setOld] = useState<Json | null>(null)
  const list = (rows: CommandDevice[], when: (d: CommandDevice) => string) => rows.length ? <div className="cc-table"><table><tbody>{rows.map((d) => <tr key={d.id}><td><button type="button" className="cc-link" onClick={() => open(d.id)}>{d.rescuer_name}</button></td><td>{d.team_name}</td><td><a href={`tel:${d.phone}`}>{d.phone}</a></td><td>{when(d)}</td></tr>)}</tbody></table></div> : <p className="cc-muted">None.</p>
  return (
    <>
      <Panel title={`SOS (${data.sos_events.length})`}>{data.sos_events.length ? <div className="cc-grid">{data.sos_events.map((e) => <SosCard key={e.id} e={e} ctx={ctx} />)}</div> : <p className="cc-muted">No open SOS.</p>}</Panel>
      <Panel title={`Safety check due or overdue (${late.length})`}>{list(late, (d) => `${d.safety_status === 'safe_overdue' ? 'Overdue' : 'Due'}, since ${time(d.safe_due_at)}`)}</Panel>
      <Panel title={`GPS lost during a mission (${lost.length})`} tools={can(data.role, 'incident_commander') && lost.length > 0 && <button type="button" className="cc-btn" disabled={busy} onClick={() => void act({ action: 'end_inactive_missions', hours: 24 }).then(setOld)}>End forgotten missions</button>}>
        {old && <div className="cc-note">{old.count ? <><p>{old.count} missions had no contact for over 24 hours: {old.names.slice(0, 12).join(', ')}{old.count > 12 && ' and others'}. Missions with an open SOS are not included.</p><Confirm disabled={busy} label={`End ${old.count} missions`} question="Are all of these people accounted for?" onYes={() => void act({ action: 'end_inactive_missions', hours: 24, confirm: true }, 'Missions ended.').then(() => setOld(null))} /></> : 'No mission has been without contact for over 24 hours.'}</div>}
        {list(lost, (d) => `GPS ${since(d.last_gps_at)}, online ${since(d.last_seen_at)}`)}</Panel>
    </>
  )
}

export function MapView({ data, open }: Ctx) {
  const [only, setOnly] = useState(true)
  const shown = data.devices.filter((d) => live(d) && (!only || active(d) || d.sos))
  return <Panel title="Live Map" tools={<label className="cc-check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />Only missions and SOS</label>}><MapBox devices={shown} partners={data.partner_units} incidents={data.incidents} onOpen={open} /></Panel>
}

export function Messages({ data, act, busy }: Ctx) {
  const f = useFields({ to: '', kind: 'message', message: '' }), team = data.teams.find((t) => t.id === f.v.to)
  const count = data.devices.filter((d) => d.active && d.approval_status === 'approved' && (!team || d.team_id === team.id)).length, name = new Map(data.devices.map((d) => [d.id, d.rescuer_name]))
  return (
    <>
      {can(data.role, 'dispatcher') && <Panel title="Broadcast message">
        <form className="cc-form" onSubmit={(e) => e.preventDefault()}>
          {f.pick('to', 'To', [['', 'Everyone'], ...data.teams.filter((t) => !t.archived_at).map((t) => [t.id, t.name] as [string, string])])}{f.pick('kind', 'Type', [['message', 'Message'], ['reminder', 'Reminder, needs acknowledgement'], ['alert', 'Alert, needs acknowledgement']])}{f.area('message', 'Text')}
          <Confirm danger={f.v.kind === 'alert'} disabled={busy || !f.v.message.trim()} label={`Send to ${count} rescuers`} question={`Send to ${team ? team.name : 'everyone'} (${count})?`} onYes={() => void act({ action: 'broadcast_message', kind: f.v.kind, message: f.v.message, scope: team ? 'team' : 'all', team_id: team?.id }, 'Message stored for delivery.').then((r) => r && f.reset())} />
        </form></Panel>}
      <Panel title="Last 24 hours"><div className="cc-table"><table><thead><tr><th>Time</th><th>From</th><th>To</th><th>Message</th><th>State</th></tr></thead><tbody>
        {data.messages.map((m) => { const own = m.sender_type !== 'rescuer', who = name.get(m.device_id || '') || '—'; return <tr key={m.id}><td>{time(m.created_at)}</td><td>{own ? 'Command' : who}</td><td>{own ? who : 'Command'}</td><td>{m.message}</td><td>{own ? (m.acknowledged_at ? 'Acknowledged' : m.read_at ? 'Read' : m.delivered_at ? 'On the phone' : 'Not delivered yet') : 'Received'}</td></tr> })}
      </tbody></table>{!data.messages.length && <p className="cc-muted">No messages.</p>}</div></Panel>
    </>
  )
}

const REPORT_KINDS: [string, string][] = [['rescue', 'Rescue needed'], ['missing', 'Missing person'], ['found', 'Found person'], ['relief', 'Relief needed']]
export function Reports({ data, act, busy }: Ctx) {
  const f = useFields({ report_type: 'rescue', person_name: '', person_age: '', place: '', contact_phone: '', description: '' }), x = useFields({ kind: 'rescuers', from: '', to: '' })
  const [closed, setClosed] = useState<CommandSnapshot['case_reports'] | null>(null), [err, setErr] = useState('')
  const name = new Map(data.devices.map((d) => [d.id, d.rescuer_name])), edit = can(data.role, 'dispatcher'), rows = closed || data.case_reports
  return (
    <>
      <Panel title={closed ? 'All reports' : `Open reports (${rows.length})`} tools={<button type="button" className="cc-btn" onClick={() => closed ? setClosed(null) : void command({ action: 'case_reports' }).then((d) => setClosed(d.reports), (e) => setErr(message(e)))}>{closed ? 'Show open only' : 'Show all'}</button>}>
        {err && <div className="cc-error">{err}</div>}
        <div className="cc-table"><table><thead><tr><th>Type</th><th>Details</th><th>Place and contact</th><th>From</th><th>State</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{words(r.report_type)}</td><td>{r.person_name && <b>{r.person_name}{r.person_age != null && `, ${r.person_age}`}: </b>}{r.people_count != null && <b>{r.people_count} people: </b>}{r.description}</td>
          <td>{r.place}{r.latitude != null && <> <a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${r.latitude}&mlon=${r.longitude}#map=16/${r.latitude}/${r.longitude}`}>Map</a></>}{r.contact_phone && <> <a href={`tel:${r.contact_phone}`}>{r.contact_phone}</a></>}</td><td>{name.get(r.device_id || '') || 'Command'}<br /><small>{time(r.received_at)}</small></td>
          <td>{edit && !closed ? <select aria-label="State" disabled={busy} value={r.status} onChange={(e) => void act({ action: 'update_case_report', id: r.id, status: e.target.value })}>{['new', 'reviewing', 'assigned', 'resolved', 'closed'].map((s) => <option key={s} value={s}>{words(s)}</option>)}</select> : words(r.status)}</td></tr>)}</tbody></table>{!rows.length && <p className="cc-muted">No reports.</p>}</div>
      </Panel>
      {edit && <Panel title="Add a report"><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void act({ action: 'create_case_report', ...f.v }, 'Report added.').then((r) => r && f.reset()) }}>{f.pick('report_type', 'Type', REPORT_KINDS)}{f.text('person_name', 'Person')}{f.text('person_age', 'Age', { type: 'number', min: 0, max: 130 })}{f.text('place', 'Place')}{f.text('contact_phone', 'Contact phone')}{f.area('description', 'What happened', { required: true })}<button className="cc-primary" disabled={busy}>Add report</button></form></Panel>}
      {can(data.role, 'incident_commander') && <Panel title="Export"><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void act({ action: 'export', kind: x.v.kind, from: x.v.from && new Date(x.v.from).toISOString(), to: x.v.to && new Date(x.v.to + 'T23:59:59').toISOString() }).then((r) => { if (r) { download(r.filename, r.csv); setErr(r.truncated ? 'The file is not complete. Choose a shorter period.' : '') } }) }}>
        {x.pick('kind', 'Records', [['rescuers', 'Rescuers'], ['missions', 'Missions'], ['gps', 'GPS positions'], ['sos', 'SOS'], ['case_reports', 'Reports'], ['mission_reports', 'Mission reports']])}{x.text('from', 'From (empty: last 30 days)', { type: 'date' })}{x.text('to', 'To', { type: 'date' })}<button className="cc-primary" disabled={busy}><Download /> Download CSV</button></form><p className="cc-muted">Files hold personal data. Each export is written to the audit log.</p></Panel>}
    </>
  )
}

export function Incidents({ data, act, busy, open }: Ctx) {
  const lead = can(data.role, 'incident_commander'), f = useFields({ name: '', severity: 'moderate', district: '', latitude: '', longitude: '', description: '' })
  const a = useFields({ device_id: '', incident_ref: '', area: '', task: '', meeting_point: '', safe_route: '', asset_id: '' }), v = useFields({ name: '', asset_type: '', identifier: '' }), [slug, setSlug] = useState('')
  const names = new Map(data.devices.map((d) => [d.id, d])), usable = data.incidents.filter((i) => i.status !== 'closed' && i.access !== 'view')
  return (
    <>
      <Panel title="Incidents">{data.incidents.filter((i) => i.status !== 'closed').map((i) => {
        const units = data.assignments.filter((x) => x.incident_ref === i.id), partners = data.partner_units.filter((p) => p.incident_id === i.id)
        return (
          <details className="cc-incident" key={i.id} open={units.some((u) => names.get(u.device_id || '')?.sos)}><summary><b>{i.name}</b> <span className="cc-pill idle">{words(i.severity)}</span> <span>{words(i.status)}, {units.length} assigned{i.access !== 'own' && `, shared by ${i.owner_name}`}</span></summary>
            <p>{i.district} {i.description}</p>
            {units.map((u) => { const d = names.get(u.device_id || ''); return <div className="cc-row" key={u.id}><span><button type="button" className="cc-link" onClick={() => u.device_id && open(u.device_id)}>{d?.rescuer_name}</button> {[u.area, u.task].filter(Boolean).join(', ')}</span><b>{words(u.status)} {can(data.role, 'dispatcher') && <Confirm danger={false} disabled={busy} label="Close" question="Close this assignment?" onYes={() => void act({ action: 'close_assignment', assignment_id: u.id })} />}</b></div> })}
            {partners.map((p) => <div className="cc-row" key={p.id}><span>{p.rescuer_name} (partner) {p.area}</span><b>{p.sos ? 'SOS' : words(p.tracking_health.toLowerCase())}</b></div>)}
            {lead && i.access === 'own' && <div className="cc-actions"><select aria-label="Incident state" disabled={busy} value={i.status} onChange={(e) => void act({ action: 'update_incident', incident_id: i.id, status: e.target.value })}>{['open', 'contained', 'closed'].map((s) => <option key={s} value={s}>{words(s)}</option>)}</select>
              {can(data.role, 'org_admin') && <><input aria-label="Partner organization code" placeholder="Partner organization code" value={slug} onChange={(e) => setSlug(e.target.value)} /><Confirm danger={false} disabled={busy || !slug} label="Share for 7 days" question={`Let ${slug} see this incident and the names and positions of its units?`} onYes={() => void act({ action: 'share_incident', incident_id: i.id, org_slug: slug, level: 'view' }, 'Incident shared.')} /><button type="button" className="cc-link" disabled={busy || !slug} onClick={() => void act({ action: 'share_incident', incident_id: i.id, org_slug: slug, level: 'none' }, 'Sharing ended.')}>Stop sharing</button></>}</div>}
          </details>)
      })}{!data.incidents.some((i) => i.status !== 'closed') && <p className="cc-muted">No open incidents.</p>}</Panel>
      {can(data.role, 'dispatcher') && <Panel title="Assign a rescuer"><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void act({ action: 'upsert_assignment', ...a.v }, 'Assigned. The rescuer is alerted.').then((r) => r && a.setV({ ...a.v, device_id: '' })) }}>
        {a.pick('incident_ref', 'Incident', [['', 'Choose'], ...usable.map((i) => [i.id, i.name] as [string, string])], { required: true })}{a.pick('device_id', 'Rescuer', [['', 'Choose'], ...data.devices.filter((d) => d.active && d.approval_status === 'approved').map((d) => [d.id, `${d.rescuer_name}, ${d.team_name} (${OP[d.operational_status]})`] as [string, string])], { required: true })}
        {a.text('area', 'Area')}{a.text('task', 'Task')}{a.text('meeting_point', 'Meeting point')}{a.text('safe_route', 'Safe route')}{a.pick('asset_id', 'Vehicle or equipment', [['', 'None'], ...data.assets.filter((x) => x.active).map((x) => [x.id, x.name] as [string, string])])}<button className="cc-primary" disabled={busy}>Assign and alert</button></form></Panel>}
      {lead && <Panel title="New incident"><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void act({ action: 'create_incident', ...f.v }, 'Incident opened.').then((r) => r && f.reset()) }}>{f.text('name', 'Name', { required: true, minLength: 2 })}{f.pick('severity', 'Severity', ['low', 'moderate', 'high', 'critical'].map((s) => [s, words(s)]))}{f.pick('district', 'District', [['', 'Not set'], ...data.districts.map((d) => [d, d] as [string, string])])}{f.text('latitude', 'Latitude', { inputMode: 'decimal' })}{f.text('longitude', 'Longitude', { inputMode: 'decimal' })}{f.area('description', 'Description')}<button className="cc-primary" disabled={busy}>Open incident</button></form></Panel>}
      {can(data.role, 'dispatcher') && <Panel title="Vehicles and equipment">{data.assets.map((x) => <Row key={x.id} k={`${x.name} (${x.asset_type})`} v={<>{x.identifier} <button type="button" className="cc-link" disabled={busy} onClick={() => void act({ action: 'upsert_asset', asset_id: x.id, name: x.name, asset_type: x.asset_type, identifier: x.identifier, team_id: x.team_id, active: !x.active })}>{x.active ? 'Set out of use' : 'Set in use'}</button></>} />)}
        <form className="cc-form" onSubmit={(e) => { e.preventDefault(); void act({ action: 'upsert_asset', ...v.v }, 'Added.').then((r) => r && v.reset()) }}>{v.text('name', 'Name', { required: true })}{v.text('asset_type', 'Type', { required: true, placeholder: 'Ambulance, drone, boat' })}{v.text('identifier', 'Plate or serial number')}<button className="cc-btn" disabled={busy}>Add</button></form></Panel>}
    </>
  )
}
type CommandSnapshot = Ctx['data']
