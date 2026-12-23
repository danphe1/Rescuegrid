import { useCallback, useEffect, useState } from 'react'
import { message, type Json } from '../shared/http'
import type { Ctx } from './CommandApp'
import { chooseOrg, command, session } from './api'
import { Enroll } from './Login'
import { Confirm, Panel, Row, useFields } from './parts'
import { can, ROLES, time, words } from './util'

export function Settings({ data, act, busy }: Ctx) {
  const o = data.organization, admin = can(data.role, 'org_admin'), platform = data.role === 'platform_admin'
  const [me, setMe] = useState<Json | null>(null), [members, setMembers] = useState<Json[]>([]), [log, setLog] = useState<Json[]>([]), [err, setErr] = useState('')
  const f = useFields({ safe_interval_minutes: String(o.safe_interval_minutes), safe_grace_minutes: String(o.safe_grace_minutes) }), m = useFields({ email: '', role: 'dispatcher' }), n = useFields({ name: '', slug: '' })
  const [auto, setAuto] = useState(o.auto_approve), [mfa, setMfa] = useState(Boolean(session()?.factors.some((x) => x.status === 'verified')))
  const load = useCallback(async () => {
    try {
      setMe(await command({ action: 'whoami' }))
      if (admin) { setMembers((await command({ action: 'members' })).members); setLog((await command({ action: 'audit_log' })).entries) }
    } catch (e) { setErr(message(e)) }
  }, [admin])
  useEffect(() => { void load() }, [load])
  const change = (body: Json, done: string) => act(body, done).then((r) => { void load(); return r })
  const roles = ROLES.filter((r) => r !== 'platform_admin' || platform).map((r) => [r, words(r)] as [string, string])
  return (
    <>
      {err && <div className="cc-error" role="alert">{err}</div>}
      <Panel title="My account"><Row k="Email" v={me?.user.email} /><Row k="Role" v={words(data.role)} /><Row k="Two-step sign-in" v={mfa ? 'On' : 'Off'} />
        {!mfa && <Enroll done={() => setMfa(true)} />}
        {me && me.organizations.length > 1 && <label>Organization<select value={o.id} onChange={(e) => { chooseOrg(e.target.value); location.reload() }}>{me.organizations.map((x: Json) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}</Panel>
      {admin && <>
        <Panel title={o.name}><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void change({ action: 'update_organization', ...f.v, auto_approve: auto }, 'Saved.') }}>{f.text('safe_interval_minutes', 'Safety check every (minutes)', { type: 'number', min: 15, max: 2880, required: true })}{f.text('safe_grace_minutes', 'Extra time before it is overdue (minutes)', { type: 'number', min: 0, max: 720, required: true })}
          <label className="cc-check wide"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Approve new rescuers at once when their team code is correct. When this is off, an admin approves each person.</label><button className="cc-primary" disabled={busy}>Save</button></form></Panel>
        <Panel title="Command staff">
          <div className="cc-table"><table><tbody>{members.map((x) => <tr key={x.id}><td>{x.email}</td><td><select aria-label={`Role of ${x.email}`} disabled={busy || x.user_id === me?.user.id} value={x.role} onChange={(e) => void change({ action: 'set_member', member_id: x.id, role: e.target.value }, 'Role changed.')}>{(x.role === 'platform_admin' && !platform ? [[x.role, words(x.role)] as [string, string]] : roles).map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select></td><td>{x.active ? 'Active' : 'Off'}</td><td>{x.user_id !== me?.user.id && <Confirm danger={x.active} disabled={busy} label={x.active ? 'Turn off access' : 'Turn on access'} question="Are you sure?" onYes={() => void change({ action: 'set_member', member_id: x.id, active: !x.active }, 'Access changed.')} />}</td></tr>)}</tbody></table></div>
          <form className="cc-form" onSubmit={(e) => { e.preventDefault(); void change({ action: 'invite_member', ...m.v }, 'Invited.').then((r) => r && m.reset()) }}>{m.text('email', 'Email', { type: 'email', required: true })}{m.pick('role', 'Role', roles)}<button className="cc-primary" disabled={busy}>Invite</button></form>
          <p className="cc-muted">Viewer sees everything except team codes. Dispatcher also sends messages, assigns and acknowledges SOS. Incident commander also closes SOS, runs incidents and exports. Org admin also manages teams, access and staff.</p></Panel>
        {platform && <Panel title="Add an organization"><form className="cc-form" onSubmit={(e) => { e.preventDefault(); void change({ action: 'create_organization', ...n.v }, 'Organization added. Choose it under My account to set it up.').then((r) => r && n.reset()) }}>{n.text('name', 'Name', { required: true })}{n.text('slug', 'Code, for example nepal-scouts', { required: true, pattern: '[a-z0-9][a-z0-9-]{1,58}[a-z0-9]' })}<button className="cc-primary" disabled={busy}>Add</button></form></Panel>}
        <Panel title="Audit log"><div className="cc-table"><table><thead><tr><th>Time</th><th>Who</th><th>Action</th><th>Result</th></tr></thead><tbody>{log.map((x) => <tr key={x.id}><td>{time(x.created_at ?? x.at)}</td><td>{members.find((y) => y.user_id === x.actor_id)?.email || data.devices.find((y) => y.id === x.actor_id)?.rescuer_name || words(x.actor_type)}</td><td>{words(x.action)}</td><td>{words(x.outcome || 'ok')}</td></tr>)}</tbody></table></div></Panel>
      </>}
    </>
  )
}
