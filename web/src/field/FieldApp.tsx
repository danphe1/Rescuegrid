import { lazy, Suspense, useLayoutEffect, useMemo, useState } from 'react'
import { Activity, Languages, Map as MapIcon, Navigation, UserRound } from 'lucide-react'
import './field.css'
import { configured } from '../shared/http'
import { LangContext, savedLang, translator, type Lang } from '../shared/lang'
import { Auth } from './Auth'
import { CaseReport, CheckIn, Home, Messages, Mission, Pending, Profile, Records, Sos, Tracking } from './screens'
import { sosView } from './state'
import { useField } from './useField'

const FieldMap = lazy(() => import('./FieldMap'))
export type Screen = 'home' | 'mission' | 'map' | 'checkin' | 'messages' | 'sos' | 'records' | 'profile' | 'tracking' | 'report'

export default function FieldApp() {
  const [lang, set] = useState<Lang>(savedLang)
  const value = useMemo(() => ({ lang, t: translator(lang), setLang: (l: Lang) => { localStorage.setItem('rr_lang', l); document.documentElement.lang = l; set(l) } }), [lang])
  return <LangContext.Provider value={value}><Shell lang={value} /></LangContext.Provider>
}

function Shell({ lang: { lang, setLang, t } }: { lang: { lang: Lang; setLang: (l: Lang) => void; t: ReturnType<typeof translator> } }) {
  const f = useField()
  const [screen, go] = useState<Screen>('home')
  useLayoutEffect(() => { scrollTo(0, 0) }, [screen]) // Otherwise a page opens halfway down, with its first choices hidden.
  const languageButton = <button type="button" onClick={() => setLang(lang === 'en' ? 'ne' : 'en')}><Languages size={17} /> {lang === 'en' ? 'नेपाली' : 'English'}</button>

  if (!configured) return <Blank text="This app has no server address. Contact Rescue Command." />
  if (f.boot === 'loading') return <Blank text={t('Opening…', 'खुल्दैछ…')} />
  if (f.boot === 'no_storage') return <Blank text={t('This browser does not allow storage. Turn off private browsing, then open the app again.', 'यो ब्राउजरले डाटा राख्न दिँदैन। निजी मोड बन्द गरी फेरि खोल्नुहोस्।')} />
  if (f.boot === 'signed_out' || !f.status) return <Auth f={f} languageButton={languageButton} />

  const s = f.status, sos = sosView(s, f.queue)
  const views = {
    home: <Home f={f} s={s} go={go} />, mission: <Mission f={f} s={s} />, checkin: <CheckIn f={f} s={s} />, messages: <Messages f={f} s={s} />,
    map: <Suspense fallback={<p>{t('Loading map…', 'नक्सा खुल्दैछ…')}</p>}><FieldMap f={f} s={s} /></Suspense>,
    sos: <Sos f={f} s={s} />, records: <Records f={f} />, profile: <Profile f={f} s={s} />, tracking: <Tracking f={f} s={s} />, report: <CaseReport f={f} />,
  }
  const tab = (id: Screen, icon: React.ReactNode, text: string) =>
    <button type="button" className={screen === id ? 'active' : ''} aria-current={screen === id ? 'page' : undefined} onClick={() => go(id)}>{icon}<small>{text}</small></button>

  return (
    <div className="live-shell">
      <header className="live-top"><div><b>{s.team?.organization || 'Nepal Scouts'}</b><span>RESCUE · FIELD UNIT</span></div>{languageButton}</header>
      {!f.online && <div className="live-notice offline" role="status">{t('No connection. Records are kept on this phone.', 'नेटवर्क छैन। विवरण यही फोनमा सुरक्षित छ।')}</div>}
      {f.notice && <div className="live-notice" role="status"><span>{f.notice}</span><button type="button" aria-label={t('Close', 'बन्द')} onClick={() => f.setNotice('')}>×</button></div>}
      {['saved', 'received', 'acknowledged'].includes(sos) && screen !== 'sos' &&
        <button type="button" className={`sos-strip ${sos}`} onClick={() => go('sos')}>{sos === 'saved' ? t('SOS NOT SENT YET. Retrying. Tap here.', 'SOS अझै पठाइएको छैन। फेरि प्रयास हुँदैछ।') : sos === 'received' ? t('SOS received by the server. Waiting for Command.', 'SOS सर्भरमा पुग्यो। Command को प्रतीक्षा।') : t('Command has acknowledged your SOS.', 'Command ले तपाईंको SOS स्वीकार गर्‍यो।')}</button>}
      <main>{s.approval_status === 'approved' || screen !== 'home' ? views[screen] : <Pending f={f} s={s} go={go} />}</main>
      <nav className="live-nav">
        {tab('home', <Navigation />, t('Home', 'गृह'))}{tab('map', <MapIcon />, t('Map', 'नक्सा'))}
        {tab('records', <Activity />, `${t('Records', 'रेकर्ड')}${f.queue.length ? ` (${f.queue.length})` : ''}`)}{tab('profile', <UserRound />, t('Profile', 'प्रोफाइल'))}
      </nav>
    </div>
  )
}
const Blank = ({ text }: { text: string }) => <div className="auth-page"><section className="auth-card"><div className="auth-mark">NS</div><p>{text}</p></section></div>
