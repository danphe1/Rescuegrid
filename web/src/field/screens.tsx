import { useCallback, useEffect, useState } from 'react'
import { AlertTriangle, Battery, CheckCircle2, ClipboardPlus, Cloud, CloudOff, Map as MapIcon, MessageCircle, Navigation, RefreshCw, Shield, Users, Wifi, WifiOff } from 'lucide-react'
import { useLang, type T } from '../shared/lang'
import { districts } from '../shared/districts'
import type { Json } from '../shared/http'
import { call, tracker } from './api'
import { BLOOD, goodPin, PhotoInput } from './Auth'
import type { Screen } from './FieldApp'
import { InstallCard } from './Install'
import { enablePush, pushState, type PushState } from './push'
import { SosHoldButton } from './SosHoldButton'
import { ago, gpsHealth, onMission, sosView, withPending } from './state'
import type { QueueItem } from './store'
import { Card, Detail, initials, Page, useAction } from './ui'
import type { Field } from './useField'

type S = NonNullable<ReturnType<typeof withPending>>
interface P { f: Field; s: S }

const opLabel = (t: T, s: string) => ({ available: t('Available', 'उपलब्ध'), alerted: t('Alerted', 'सूचित'), en_route: t('En route', 'बाटोमा'), on_mission: t('On mission', 'मिसनमा'), returning: t('Returning', 'फर्किँदै'), off_duty: t('Off duty', 'ड्युटी बाहिर') } as Json)[s] || s
const safeLabel = (t: T, s: string) => ({ safe_confirmed: t('Safe confirmed', 'सुरक्षित पुष्टि'), safe_due: t('Safety check due', 'सुरक्षा जाँचको समय'), safe_overdue: t('Safety check overdue', 'सुरक्षा जाँच ढिलो'), sos: 'SOS' } as Json)[s] || s
const time = (v?: string | null) => (v ? new Date(v).toLocaleString() : '—')

function useClock() {
  const [, tick] = useState(0)
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 5000); return () => clearInterval(id) }, [])
}
function useGps({ f, s }: P) {
  const { t } = useLang()
  useClock()
  const at = f.lastFix?.captured_at || s.last_position?.captured_at
  const health = gpsHealth(f.tracking, at ? new Date(at).getTime() : null, f.gpsError)
  const text = { STANDBY: t('TRACKING OFF', 'ट्र्याकिङ बन्द'), LIVE: t('GPS LIVE', 'GPS चालु'), DELAYED: t('GPS DELAYED', 'GPS ढिलो'), LOST: t('GPS LOST', 'GPS हरायो'), OFF: t('LOCATION OFF', 'लोकेसन बन्द'), WAITING: t('WAITING FOR GPS', 'GPS पर्खँदै') }[health]
  return { health, text, last: at ? `${t('Last position', 'अन्तिम स्थान')} ${ago(new Date(at).getTime())} ${t('ago', 'अघि')}` : t('No position yet', 'स्थान छैन') }
}

export function Pending({ f, s, go }: P & { go: (x: Screen) => void }) {
  const { t } = useLang()
  const held = s.approval_status === 'hold'
  return (
    <Page title={held ? t('Access on hold', 'पहुँच रोकिएको छ') : t('Waiting for approval', 'स्वीकृतिको प्रतीक्षा')}>
      <Card>
        <p>{held ? t('Rescue Command has put your access on hold. Contact them to find out why.', 'Rescue Command ले तपाईंको पहुँच रोकेको छ। कारण बुझ्न सम्पर्क गर्नुहोस्।') : t('Rescue Command is checking your registration. This page updates by itself.', 'Rescue Command ले तपाईंको दर्ता जाँच गर्दैछ। यो पेज आफैँ अद्यावधिक हुन्छ।')}</p>
        <Detail k={t('Name', 'नाम')} v={s.rescuer_name} /><Detail k={t('Team', 'टोली')} v={s.team?.name} />
      </Card>
      <p>{t('In an emergency you can still send an SOS. Command will see that it comes from a person who is not approved yet.', 'आपतकालमा SOS पठाउन सकिन्छ। Command ले यो स्वीकृत नभएको व्यक्तिबाट आएको देख्नेछ।')}</p>
      <SosHoldButton onConfirm={() => { void f.sos(); go('sos') }} />
    </Page>
  )
}

function MissionButton({ f, s }: P) {
  const { t } = useLang(), a = useAction()
  const step = ({ en_route: ['start', t('Start mission', 'मिसन सुरु')], on_mission: ['returning', t('Returning', 'फर्किँदै')], returning: ['end', t('End mission', 'मिसन अन्त्य')] } as Record<string, string[]>)[s.operational_status] || ['en_route', t('En route', 'बाटोमा')]
  const act = (action: string) => a.run(() => f.record('EVENT', { action, ...f.freshPosition() }))
  return (
    <>
      <button type="button" className="start" disabled={a.busy} onClick={() => void act(step[0])}><Navigation /><b>{step[1]}</b>
        {s.pending.length > 0 && <small>{t('Saved. Not sent yet.', 'सुरक्षित। अझै पठाइएको छैन।')}</small>}</button>
      {['available', 'alerted', 'off_duty'].includes(s.operational_status) && <button type="button" disabled={a.busy} onClick={() => void act('start')}><Navigation /><b>{t('Start mission now', 'मिसन अहिले सुरु')}</b></button>}
      {s.operational_status === 'on_mission' && <button type="button" disabled={a.busy} onClick={() => void act('end')}><CheckCircle2 /><b>{t('End mission', 'मिसन अन्त्य')}</b></button>}
    </>
  )
}

export function Home({ f, s, go }: P & { go: (x: Screen) => void }) {
  const { t } = useLang(), gps = useGps({ f, s }), a = useAction()
  const as = s.assignment, unread = (s.messages || []).filter((m) => !m.read_at).length
  const tone = { LOST: 'danger', OFF: 'danger', DELAYED: 'warn', WAITING: 'warn', LIVE: 'ok', STANDBY: 'idle' }[gps.health]
  const safePending = s.pending.includes('safe')
  return (
    <>
      <section className="field-id">
        {s.profile?.profile_photo_data_url ? <img src={s.profile.profile_photo_data_url} alt="" /> : <div className="avatar">{initials(s.rescuer_name)}</div>}
        <div><span>{s.team?.name}</span><h1>{s.rescuer_name}</h1><p>{s.team?.is_leader ? t('Team leader', 'टोली नेता') : t('Approved rescuer', 'स्वीकृत उद्धारकर्मी')}</p></div>
      </section>
      <section className="status-row">
        <div><small>{t('Status', 'अवस्था')}</small><b>{opLabel(t, s.operational_status)}</b></div>
        <div><small>{t('Safety', 'सुरक्षा')}</small><b className={['safe_overdue', 'sos'].includes(s.safety_status) ? 'red' : ''}>{safeLabel(t, s.safety_status)}</b></div>
      </section>
      <button type="button" className={`track-banner ${tone}`} onClick={() => go('tracking')}>
        <span className="dot" /><div><b>{gps.text}</b><small>{gps.last}{f.queue.length > 0 && ` · ${f.queue.length} ${t('not sent', 'पठाउन बाँकी')}`}</small></div>{f.online ? <Wifi /> : <WifiOff />}
      </button>
      <button type="button" className="mission-card" onClick={() => go('mission')}>
        <span>{t('CURRENT ASSIGNMENT', 'हालको जिम्मेवारी')}</span><h2>{as?.incident_name || as?.incident_id || t('No assignment', 'जिम्मेवारी छैन')}</h2>
        <p>{as?.area || t('Command has not assigned an area.', 'Command ले क्षेत्र तोकेको छैन।')}</p>{as?.task && <b>{as.task}</b>}
      </button>
      <div className="five-actions">
        <MissionButton f={f} s={s} />
        <button type="button" onClick={() => go('checkin')}><CheckCircle2 /><b>{t('Check in', 'चेक-इन')}</b></button>
        <button type="button" onClick={() => go('messages')}><MessageCircle /><b>{t('Messages', 'सन्देश')}{unread > 0 && ` (${unread})`}</b></button>
        <button type="button" onClick={() => go('report')}><ClipboardPlus /><b>{t('Report', 'रिपोर्ट')}</b></button>
        <button type="button" onClick={() => go('map')}><MapIcon /><b>{t('Map', 'नक्सा')}</b></button>
      </div>
      <button type="button" className="safe-live" disabled={!onMission(s) || a.busy} onClick={() => void a.run(() => f.record('EVENT', { action: 'safe', ...f.freshPosition() }))}>
        <Shield /><span><b>{t('I AM SAFE', 'म सुरक्षित छु')}</b><small>{safePending ? t('Saved. Not sent yet.', 'सुरक्षित। अझै पठाइएको छैन।') : s.safe_due_at && onMission(s) ? `${t('Next check', 'अर्को जाँच')}: ${time(s.safe_due_at)}` : t('For use during a mission', 'मिसनको समयमा प्रयोग गर्नुहोस्')}</small></span>
      </button>
      <SosHoldButton onConfirm={() => { void f.sos(); go('sos') }} />
      <InstallCard canHide />
      <div className="utility-row">
        <button type="button" onClick={() => go('records')}><Cloud />{t('Unsent records', 'पठाउन बाँकी')} · {f.queue.length}</button>
        <button type="button" onClick={() => go('tracking')}><Battery />{t('Tracking and alerts', 'ट्र्याकिङ र सूचना')}</button>
      </div>
    </>
  )
}

export function Mission({ f, s }: P) {
  const { t } = useLang(), a = s.assignment, act = useAction()
  const [note, setNote] = useState('')
  return (
    <Page title={t('Mission', 'मिसन')}>
      <Card>
        <Detail k={t('Incident', 'घटना')} v={a?.incident_name || a?.incident_id} /><Detail k={t('Team', 'टोली')} v={s.team?.name} />
        <Detail k={t('Area', 'क्षेत्र')} v={a?.area} /><Detail k={t('Task', 'काम')} v={a?.task} /><Detail k={t('Meeting point', 'भेट्ने ठाउँ')} v={a?.meeting_point} />
        <Detail k={t('Safe route', 'सुरक्षित बाटो')} v={a?.safe_route} /><Detail k={t('Vehicle or equipment', 'सवारी वा उपकरण')} v={a?.asset?.name} /><Detail k={t('Status', 'अवस्था')} v={opLabel(t, s.operational_status)} />
      </Card>
      {s.approval_status === 'approved' && <>
        <div className="five-actions"><MissionButton f={f} s={s} /></div>
        <h2>{t('Mission report', 'मिसन रिपोर्ट')}</h2>
        <textarea value={note} maxLength={3000} aria-label={t('Mission report', 'मिसन रिपोर्ट')} onChange={(e) => setNote(e.target.value)} placeholder={t('What was done, what is still needed', 'के गरियो, के बाँकी छ')} />
        <button type="button" className="primary" disabled={act.busy || !note.trim()} onClick={() => void act.run(async () => { if (await f.record('REPORT', { action: 'report', note, ...f.freshPosition() }, t('Report saved on this phone.', 'रिपोर्ट फोनमा सुरक्षित भयो।'))) setNote('') })}>{t('Save report', 'रिपोर्ट सुरक्षित')}</button>
      </>}
    </Page>
  )
}

const CHECKINS: [string, string][] = [['Reached location', 'स्थानमा पुगेँ'], ['Need medical', 'उपचार चाहियो'], ['Need transport', 'यातायात चाहियो'], ['Need food/water', 'खाना/पानी चाहियो'], ['Area searched', 'क्षेत्र खोजियो'], ['Victim found', 'पीडित भेटियो'], ['Custom note', 'अन्य टिप्पणी']]
export function CheckIn({ f, s }: P) {
  const { t } = useLang(), a = useAction()
  const [type, setType] = useState(CHECKINS[0][0]), [note, setNote] = useState('')
  const saved = t('Saved on this phone. Sending when possible.', 'फोनमा सुरक्षित भयो। सम्भव हुँदा पठाइनेछ।')
  return (
    <Page title={t('Check in', 'चेक-इन')}>
      <div className="choice-grid">{CHECKINS.map(([en, ne]) => <button type="button" key={en} aria-pressed={type === en} className={type === en ? 'selected' : ''} onClick={() => setType(en)}>{t(en, ne)}</button>)}</div>
      <textarea value={note} maxLength={3000} aria-label={t('Note', 'टिप्पणी')} onChange={(e) => setNote(e.target.value)} placeholder={t('Note', 'टिप्पणी')} />
      <div className="stack">
        <button type="button" className="primary" disabled={a.busy} onClick={() => void a.run(async () => { if (await f.record('CHECK_IN', { action: 'checkin', type, note, assignment_id: s.assignment?.id, ...f.freshPosition() }, saved)) setNote('') })}>{t('Save check-in', 'चेक-इन सुरक्षित')}</button>
        <PhotoInput label={t('Add a photo', 'फोटो थप्नुहोस्')} onError={a.setError} onPhoto={(photo) => void a.run(() => f.record('MEDIA', { action: 'mission_photo', photo_data_url: photo, caption: [t(type, type), note].filter(Boolean).join(': ').slice(0, 300), ...f.freshPosition() }, saved))} />
      </div>
      {a.errorBox}
    </Page>
  )
}

export function CaseReport({ f }: { f: Field }) {
  const { t } = useLang(), a = useAction()
  const empty = { report_type: 'rescue', person_name: '', person_age: '', people_count: '', description: '', contact_phone: '', place: '' }
  const [v, setV] = useState(empty)
  const kinds: [string, string][] = [['rescue', t('Rescue needed', 'उद्धार चाहियो')], ['missing', t('Missing person', 'हराएको व्यक्ति')], ['found', t('Found person', 'भेटिएको व्यक्ति')], ['relief', t('Relief needed', 'राहत चाहियो')]]
  const input = (k: keyof typeof v, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label>{label}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...p} /></label>
  return (
    <Page title={t('Send a report', 'रिपोर्ट पठाउनुहोस्')}>
      <div className="choice-grid">{kinds.map(([id, text]) => <button type="button" key={id} aria-pressed={v.report_type === id} className={v.report_type === id ? 'selected' : ''} onClick={() => setV({ ...v, report_type: id })}>{text}</button>)}</div>
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { if (await f.record('REPORT', { action: 'case_report', ...v, ...f.freshPosition() }, t('Report saved. Sending when possible.', 'रिपोर्ट सुरक्षित भयो।'))) setV(empty) }) }}>
        {['missing', 'found'].includes(v.report_type) ? <>{input('person_name', t('Name of the person', 'व्यक्तिको नाम'))}{input('person_age', t('Age', 'उमेर'), { type: 'number', min: 0, max: 130 })}</> : input('people_count', t('Number of people', 'व्यक्ति संख्या'), { type: 'number', min: 0, max: 100000 })}
        {input('place', t('Place', 'ठाउँ'))}{input('contact_phone', t('Contact phone', 'सम्पर्क फोन'), { inputMode: 'tel' })}
        <label>{t('What happened', 'के भयो')}<textarea required maxLength={3000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
        {a.errorBox}<button className="primary" disabled={a.busy}>{t('Save report', 'रिपोर्ट सुरक्षित')}</button>
      </form>
    </Page>
  )
}

export function Messages({ f, s }: P) {
  const { t } = useLang(), a = useAction()
  const [text, setText] = useState('')
  const waiting = f.queue.filter((i) => i.kind === 'MESSAGE')
  const mark = (id: string, action: string) => a.run(async () => { await tracker({ action, message_id: id }, f.token()); await f.refresh() })
  return (
    <Page title={t('Messages', 'सन्देश')}>
      {a.errorBox}
      {(s.messages || []).map((m) => {
        const urgent = m.priority !== 'normal'
        return (
          <article key={m.id} className={`message ${urgent && !m.acknowledged_at ? 'urgent' : ''}`}>
            {urgent && <b>{m.priority === 'emergency' ? t('EMERGENCY', 'आपतकालीन') : t('URGENT', 'जरुरी')}</b>}<p>{m.message}</p><small>{time(m.created_at)}</small>
            <div>{urgent ? (m.acknowledged_at ? <small>✓ {t('Acknowledged', 'स्वीकार गरियो')}</small> : <button type="button" className="primary" disabled={a.busy} onClick={() => void mark(m.id, 'ack_message')}>{t('Acknowledge', 'स्वीकार गर्नुहोस्')}</button>)
              : !m.read_at && <button type="button" disabled={a.busy} onClick={() => void mark(m.id, 'read_message')}>{t('Mark as read', 'पढेको चिन्ह')}</button>}</div>
          </article>
        )
      })}
      {!s.messages?.length && <p className="muted">{t('No messages from Command.', 'Command बाट सन्देश छैन।')}</p>}
      {waiting.map((i) => <article key={i.id} className="message"><p>{String(i.body.message)}</p><small>{t('Not sent yet', 'अझै पठाइएको छैन')}</small></article>)}
      {s.approval_status === 'approved' && <>
        <textarea value={text} maxLength={3000} aria-label={t('Message to Command', 'Command लाई सन्देश')} onChange={(e) => setText(e.target.value)} placeholder={t('Message to Command', 'Command लाई सन्देश')} />
        <button type="button" className="primary" disabled={a.busy || !text.trim()} onClick={() => void a.run(async () => { if (await f.record('MESSAGE', { action: 'send_message', message: text.trim() })) setText('') })}>{t('Send', 'पठाउनुहोस्')}</button>
      </>}
    </Page>
  )
}

export function Sos({ f, s }: P) {
  const { t } = useLang(), view = sosView(s, f.queue)
  useClock()
  const item = f.queue.find((i) => i.kind === 'SOS')
  const [title, body] = {
    none: [t('No SOS is active', 'SOS सक्रिय छैन'), t('Press and hold the button for 3 seconds to alert Command.', 'Command लाई खबर गर्न ३ सेकेन्ड थिच्नुहोस्।')],
    saved: [t('SOS NOT SENT YET', 'SOS अझै पठाइएको छैन'), t('It is saved on this phone and the app keeps trying. Command does not know about it yet. Use every other way to call for help.', 'यो फोनमा सुरक्षित छ र एपले प्रयास गरिरहेको छ। Command लाई अझै थाहा छैन। मद्दतका लागि अन्य सबै उपाय अपनाउनुहोस्।')],
    received: [t('SOS RECEIVED BY THE SERVER', 'SOS सर्भरमा पुग्यो'), t('Command has not acknowledged it yet. Stay where you are if it is safe.', 'Command ले अझै स्वीकार गरेको छैन। सुरक्षित भए त्यहीँ बस्नुहोस्।')],
    acknowledged: [t('COMMAND HAS ACKNOWLEDGED', 'COMMAND ले स्वीकार गर्‍यो'), t('Command has seen your SOS. Follow their instructions.', 'Command ले तपाईंको SOS देख्यो। निर्देशन पालना गर्नुहोस्।')],
    resolved: [t('SOS CLOSED', 'SOS बन्द भयो'), t('Command closed your last SOS. If you need help again, send a new one.', 'Command ले अघिल्लो SOS बन्द गर्‍यो। फेरि मद्दत चाहिए नयाँ SOS पठाउनुहोस्।')],
  }[view]
  const open = ['saved', 'received', 'acknowledged'].includes(view)
  return (
    <Page title="SOS">
      <section className={`sos-panel ${view}`} role="alert"><AlertTriangle /><h2>{title}</h2><p>{body}</p>
        {item && <Detail k={t('Pressed', 'थिचिएको')} v={time(item.capturedAt)} />}{item && item.attempts > 0 && <Detail k={t('Tries', 'प्रयास')} v={String(item.attempts)} />}
        {view === 'received' && <Detail k={t('Received', 'प्राप्त')} v={time(s.sos_raised_at)} />}{view === 'acknowledged' && <Detail k={t('Acknowledged', 'स्वीकृत')} v={time(s.sos_acknowledged_at)} />}
        {open && <Detail k={t('My position', 'मेरो स्थान')} v={f.gpsError || (f.lastFix ? `${f.lastFix.latitude.toFixed(5)}, ${f.lastFix.longitude.toFixed(5)}` : t('Searching…', 'खोज्दै…'))} />}
      </section>
      {view === 'saved' && <button type="button" className="primary wide" onClick={() => void f.flush(true)}><RefreshCw /> {t('Try again now', 'अहिले फेरि प्रयास')}</button>}
      <div className="call-row"><a href="tel:100">{t('Call Police 100', 'प्रहरी १००')}</a><a href="tel:102">{t('Call Ambulance 102', 'एम्बुलेन्स १०२')}</a></div>
      <p className="muted">{t('Without a connection: shout, use a whistle or torch, and send another team member for help.', 'नेटवर्क नभए: कराउनुहोस्, सिट्ठी वा टर्च प्रयोग गर्नुहोस्, साथीलाई मद्दत लिन पठाउनुहोस्।')}</p>
      {!open && <SosHoldButton onConfirm={() => void f.sos()} />}
    </Page>
  )
}

export function Records({ f }: { f: Field }) {
  const { t } = useLang()
  const names: Record<QueueItem['kind'], string> = { SOS: 'SOS', EVENT: t('Mission step', 'मिसन चरण'), CHECK_IN: t('Check-in', 'चेक-इन'), MESSAGE: t('Message', 'सन्देश'), REPORT: t('Report', 'रिपोर्ट'), GPS: 'GPS', MEDIA: t('Photo', 'फोटो') }
  const gps = f.queue.filter((i) => i.kind === 'GPS').length, rest = f.queue.filter((i) => i.kind !== 'GPS').reverse()
  return (
    <Page title={t('Unsent records', 'पठाउन बाँकी रेकर्ड')}>
      <section className={`connect ${f.online ? 'ok' : 'warn'}`}>{f.online ? <Cloud /> : <CloudOff />}<div><b>{f.online ? t('Connected', 'जोडिएको') : t('No connection', 'नेटवर्क छैन')}</b><p>{t('A record stays here until the server confirms it.', 'सर्भरले पुष्टि नगरेसम्म रेकर्ड यहीँ रहन्छ।')}</p></div></section>
      <Card><Detail k={t('Positions', 'स्थान')} v={String(gps)} /><Detail k={t('Other records', 'अन्य रेकर्ड')} v={String(rest.length)} /></Card>
      <button type="button" className="primary" disabled={!f.queue.length} onClick={() => void f.flush()}><RefreshCw /> {t('Send now', 'अहिले पठाउनुहोस्')}</button>
      {rest.map((i) => (
        <article className="event" key={i.id}><b>{names[i.kind]}{i.kind === 'EVENT' && `: ${i.body.action}`}</b> <span>{i.state === 'rejected' ? t('Refused by the server', 'सर्भरले अस्वीकार गर्‍यो') : t('Waiting', 'पर्खँदै')}</span><br /><small>{time(i.capturedAt)}</small>
          {i.error && <p>{i.error}</p>}
          {i.state === 'rejected' && <div className="row-actions"><button type="button" onClick={() => void f.retry(i)}>{t('Try again', 'फेरि प्रयास')}</button><button type="button" onClick={() => void f.discard(i)}>{t('Delete', 'मेटाउनुहोस्')}</button></div>}
        </article>
      ))}
    </Page>
  )
}

export function Tracking({ f, s }: P) {
  const { t } = useLang(), gps = useGps({ f, s }), a = useAction()
  const [push, setPush] = useState<PushState | ''>('')
  useEffect(() => { pushState(f.token()).then(setPush, () => setPush('off')) }, [f.token]) // eslint-disable-line react-hooks/exhaustive-deps
  const pushText: Record<string, string> = { '': '…', on: t('On', 'चालु'), off: t('Off', 'बन्द'), denied: t('Blocked in the browser settings', 'ब्राउजर सेटिङमा रोकिएको'), unsupported: t('Not possible in this browser', 'यो ब्राउजरमा सम्भव छैन'), not_configured: t('Not set up on the server', 'सर्भरमा तयार छैन') }
  return (
    <Page title={t('Tracking and alerts', 'ट्र्याकिङ र सूचना')}>
      <Card>
        <Detail k={t('Tracking', 'ट्र्याकिङ')} v={f.tracking ? t('On: mission or SOS is active', 'चालु: मिसन वा SOS सक्रिय') : t('Off: no active mission', 'बन्द: सक्रिय मिसन छैन')} />
        <Detail k="GPS" v={gps.text} /><Detail k={t('Last position', 'अन्तिम स्थान')} v={gps.last} />
        <Detail k={t('Accuracy', 'शुद्धता')} v={f.lastFix ? `±${Math.round(f.lastFix.accuracy)} m` : '—'} /><Detail k={t('Unsent positions', 'पठाउन बाँकी स्थान')} v={String(f.queue.filter((q) => q.kind === 'GPS').length)} />
        <Detail k={t('Alerts on this phone', 'यो फोनमा सूचना')} v={pushText[push]} />
      </Card>
      {f.gpsError && <div className="error-box">{f.gpsError}. {t('Turn on location in the phone settings and allow it for this app.', 'फोन सेटिङमा लोकेसन खोली एपलाई अनुमति दिनुहोस्।')}</div>}
      {push === 'off' && <button type="button" className="primary" disabled={a.busy} onClick={() => void a.run(async () => setPush(await enablePush(f.token())))}>{t('Turn on alerts', 'सूचना चालु गर्नुहोस्')}</button>}
      {a.errorBox}
      <label className="check"><input type="checkbox" checked={f.lowData} onChange={(e) => f.setLowData(e.target.checked)} /><span>{t('Low data mode: a position each minute, sent every 2 minutes. An SOS is always sent at once.', 'कम डाटा मोड: प्रति मिनेट एक स्थान, हरेक २ मिनेटमा पठाइन्छ। SOS तुरुन्तै पठाइन्छ।')}</span></label>
      <label className="check"><input type="checkbox" checked={f.keepAwake} onChange={(e) => f.setKeepAwake(e.target.checked)} /><span>{t('Keep the screen on during a mission. Without this, the phone locks itself and tracking stops. It uses more battery.', 'मिसनमा स्क्रिन खुला राख्ने। नत्र फोन लक भई ट्र्याकिङ रोकिन्छ। यसले ब्याट्री बढी खान्छ।')}</span></label>
      <div className="privacy"><Shield /><p>{t('Your position is recorded only during a mission or an open SOS. This web app cannot record while the phone screen is off or another app is in front. Keep it open during a mission.', 'तपाईंको स्थान मिसन वा SOS को समयमा मात्र रेकर्ड हुन्छ। स्क्रिन बन्द हुँदा वा अर्को एप खोल्दा यो वेब एपले रेकर्ड गर्न सक्दैन। मिसनमा यसलाई खुला राख्नुहोस्।')}</p></div>
    </Page>
  )
}

export function Profile({ f, s }: P) {
  const { t } = useLang(), a = useAction(), p = s.profile
  const [v, setV] = useState({ address: p?.address || '', blood_group: p?.blood_group || '', emergency_contact_name: p?.emergency_contact_name || '', emergency_contact_phone: p?.emergency_contact_phone || '', email: p?.email || '' })
  const [district, setDistrict] = useState(p?.deployment_district || ''), [pin, setPin] = useState({ current_pin: '', new_pin: '' }), [done, setDone] = useState(''), [leave, setLeave] = useState(false)
  const [roster, setRoster] = useState<{ id: string; name: string; photo: string | null }[] | null>(null)
  const save = (work: () => Promise<unknown>) => { setDone(''); return a.run(async () => { await work(); await f.refresh(); setDone(t('Saved.', 'सुरक्षित भयो।')) }) }
  const update = (b: Json) => tracker({ action: 'profile', ...b }, f.token(), 60_000)
  const leader = s.team?.is_leader
  const load = useCallback(() => call('rescue-team-leader-roster', {}, f.token()).then((d) => setRoster(d.members), () => setRoster(null)), [f.token]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (leader) void load() }, [leader, load])
  const input = (k: keyof typeof v, label: string, x: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label>{label}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...x} /></label>
  const unsent = f.queue.length
  return (
    <Page title={t('Profile', 'प्रोफाइल')}>
      <Card><Detail k={t('Name', 'नाम')} v={s.rescuer_name} /><Detail k={t('Phone', 'फोन')} v={s.phone} /><Detail k={t('Team', 'टोली')} v={s.team?.name} /></Card>
      <InstallCard />
      {done && <div className="ok-box" role="status">{done}</div>}{a.errorBox}
      {s.approval_status === 'approved' && <>
        <form onSubmit={(e) => { e.preventDefault(); void save(() => update(v)) }}>
          {input('address', t('Address', 'ठेगाना'))}
          <label>{t('Blood group', 'रक्त समूह')}<select value={v.blood_group} onChange={(e) => setV({ ...v, blood_group: e.target.value })}>{[...new Set([v.blood_group, ...BLOOD])].map((x) => <option key={x}>{x}</option>)}</select></label>
          {input('emergency_contact_name', t('Emergency contact name', 'आपतकालीन सम्पर्क व्यक्ति'))}{input('emergency_contact_phone', t('Emergency contact mobile', 'आपतकालीन सम्पर्क मोबाइल'), { inputMode: 'tel' })}{input('email', t('Email (optional)', 'इमेल (ऐच्छिक)'), { type: 'email' })}
          <button className="primary" disabled={a.busy}>{t('Save profile', 'प्रोफाइल सुरक्षित')}</button>
        </form>
        <PhotoInput front label={t('Change photo', 'फोटो बदल्नुहोस्')} onError={a.setError} onPhoto={(photo) => void save(() => update({ profile_photo_data_url: photo }))} />
        <label>{t('Deployment district', 'खटिने जिल्ला')}<select value={district} disabled={a.busy} onChange={(e) => { const d = e.target.value; void save(() => call('rescue-deployment-api', { action: 'set', deployment_district: d }, f.token())).then((ok) => ok && setDistrict(d)) }}>{[...new Set([district, ...districts])].map((x) => <option key={x}>{x}</option>)}</select></label>
        <form onSubmit={(e) => { e.preventDefault(); void save(async () => { if (!goodPin(pin.new_pin)) throw new Error(t('Choose a code of at least 6 characters that is not a simple pattern.', 'कम्तीमा ६ अक्षरको कोड राख्नुहोस्।')); await update(pin); setPin({ current_pin: '', new_pin: '' }) }) }}>
          <h2>{t('Change rescuer code', 'उद्धारकर्मी कोड बदल्नुहोस्')}</h2>
          <label>{t('Current code', 'हालको कोड')}<input type="password" autoComplete="current-password" required value={pin.current_pin} onChange={(e) => setPin({ ...pin, current_pin: e.target.value })} /></label>
          <label>{t('New code', 'नयाँ कोड')}<input type="password" autoComplete="new-password" required value={pin.new_pin} onChange={(e) => setPin({ ...pin, new_pin: e.target.value })} /></label>
          <button className="primary" disabled={a.busy}>{t('Change code', 'कोड बदल्नुहोस्')}</button>
        </form>
      </>}
      {leader && roster && <Card><h2><Users size={18} /> {t('My team', 'मेरो टोली')} ({roster.length})</h2>{roster.map((m) => <div className="roster" key={m.id}>{m.photo ? <img src={m.photo} alt="" /> : <span className="avatar">{initials(m.name)}</span>}{m.name}</div>)}</Card>}
      <Card>
        {!leave ? <button type="button" className="linkbtn" onClick={() => setLeave(true)}>{t('Sign out', 'लगआउट')}</button> : <>
          <p>{f.tracking ? t('Your mission or SOS is still active. End it before you sign out, or Command will keep waiting for you.', 'तपाईंको मिसन वा SOS अझै सक्रिय छ। लगआउट अघि अन्त्य गर्नुहोस्।') : unsent ? t(`${unsent} records are not sent yet. They stay on this phone and are sent only when you sign in here again.`, `${unsent} रेकर्ड पठाउन बाँकी छ। यही फोनमा फेरि लगइन गरेपछि मात्र पठाइनेछ।`) : t('Sign out of this phone?', 'यो फोनबाट लगआउट गर्ने?')}</p>
          <div className="row-actions"><button type="button" onClick={() => setLeave(false)}>{t('Stay signed in', 'लगइनमै रहने')}</button><button type="button" className="danger-btn" onClick={() => void f.signOut()}>{t('Sign out', 'लगआउट')}</button></div>
        </>}
        <p className="muted"><a href="/privacy.html" target="_blank" rel="noreferrer">{t('Privacy policy', 'गोपनीयता नीति')}</a></p>
      </Card>
      <DeleteAccount f={f} s={s} />
    </Page>
  )
}

function DeleteAccount({ f, s }: P) {
  const { t } = useLang(), a = useAction()
  const [open, setOpen] = useState(false), [pin, setPin] = useState('')
  if (!open) return <button type="button" className="linkbtn" onClick={() => setOpen(true)}>{t('Delete my account', 'मेरो खाता मेटाउने')}</button>
  return (
    <Card>
      <h2>{t('Delete my account', 'मेरो खाता मेटाउने')}</h2>
      <p>{t('This removes your profile, contact data, photos and messages for good. Rescue records stay without your name.', 'यसले तपाईंको विवरण, सम्पर्क, फोटो र सन्देश सधैँका लागि मेटाउँछ। नामविना उद्धार रेकर्ड रहन्छ।')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await call('rescue-account-delete', { phone: s.phone, pin, confirm: true }); await f.signOut() }) }}>
        <label>{t('Your rescuer code', 'तपाईंको उद्धारकर्मी कोड')}<input type="password" autoComplete="current-password" required value={pin} onChange={(e) => setPin(e.target.value)} /></label>{a.errorBox}
        <div className="row-actions"><button type="button" onClick={() => setOpen(false)}>{t('Keep my account', 'खाता राख्ने')}</button><button className="danger-btn" disabled={a.busy || !pin}>{t('Delete for good', 'सधैँका लागि मेटाउने')}</button></div>
      </form>
    </Card>
  )
}
