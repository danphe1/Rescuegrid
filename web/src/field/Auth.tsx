import { useState } from 'react'
import { useLang } from '../shared/lang'
import { compressPhoto } from '../shared/image'
import { districts } from '../shared/districts'
import { call, deviceLabel, tracker } from './api'
import { InstallCard } from './Install'
import { useAction } from './ui'
import type { Field } from './useField'

export const BLOOD = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-', 'Unknown']
const mobile = (v: string) => /^(?:\+?977)?9[678]\d{8}$/.test(v.replace(/[\s-]/g, ''))
export const goodPin = (v: string) => v.length >= 6 && !/^(\d)\1+$/.test(v) && !['123456', '654321', '12345678'].includes(v)

export function Auth({ f, languageButton }: { f: Field; languageButton: React.ReactNode }) {
  const { t } = useLang()
  const [mode, setMode] = useState<'login' | 'register'>(() => (new URLSearchParams(location.search).has('team_code') ? 'register' : 'login'))
  return (
    <div className="auth-page">
      <section className="auth-card">
        <div className="auth-lang">{languageButton}</div>
        <div className="auth-mark">NS</div>
        <p className="eyebrow">NEPAL SCOUTS RESCUE</p>
        <h1>{mode === 'login' ? t('Rescuer Login', 'उद्धारकर्मी लगइन') : t('Join a rescue team', 'उद्धार टोलीमा दर्ता')}</h1>
        {f.notice && <div className="error-box">{f.notice}</div>}
        <InstallCard />
        {mode === 'login' ? <Login f={f} /> : <Register f={f} />}
        <button type="button" className="linkbtn" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? t('New rescuer? Register', 'नयाँ उद्धारकर्मी? दर्ता गर्नुहोस्') : t('Already registered? Sign in', 'दर्ता भइसकेको छ? लगइन गर्नुहोस्')}
        </button>
        <p className="muted">{t('In danger now? Call Police 100 or Ambulance 102.', 'अहिले खतरामा हुनुहुन्छ? प्रहरी १०० वा एम्बुलेन्स १०२ मा फोन गर्नुहोस्।')}</p>
      </section>
    </div>
  )
}

function Login({ f }: { f: Field }) {
  const { t } = useLang(), a = useAction()
  const [phone, setPhone] = useState(''), [pin, setPin] = useState('')
  const go = () => a.run(async () => {
    const d = await tracker({ action: 'login', phone, pin, device_label: deviceLabel() })
    await f.signIn(d.device_token, d.device_id)
  })
  return (
    <form onSubmit={(e) => { e.preventDefault(); void go() }}>
      <label>{t('Phone', 'फोन')}<input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" required /></label>
      <label>{t('Rescuer code', 'उद्धारकर्मी कोड')}<input value={pin} onChange={(e) => setPin(e.target.value)} type="password" autoComplete="current-password" required /></label>
      {a.errorBox}
      <button className="primary" disabled={a.busy || !phone || pin.length < 4}>{a.busy ? t('Please wait…', 'पर्खनुहोस्…') : t('Sign in', 'लगइन')}</button>
      <p className="muted">{t('Forgot your code? Rescue Command can remove your old registration so that you can register again.', 'कोड बिर्सनुभयो? Rescue Command ले पुरानो दर्ता हटाएपछि फेरि दर्ता गर्न सक्नुहुन्छ।')}</p>
    </form>
  )
}

function Register({ f }: { f: Field }) {
  const { t } = useLang(), a = useAction()
  const [v, setV] = useState({ team_code: new URLSearchParams(location.search).get('team_code') || '', name: '', phone: '', pin: '', pin2: '', address: '', blood_group: '', deployment_district: '', emergency_contact_name: '', emergency_contact_phone: '', email: '' })
  const [photo, setPhoto] = useState(''), [terms, setTerms] = useState(false)
  const input = (k: keyof typeof v, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) =>
    <label>{label}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} required {...props} /></label>
  const options = (k: keyof typeof v, label: string, list: readonly string[]) =>
    <label>{label}<select value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} required><option value="">{t('Choose', 'छान्नुहोस्')}</option>{list.map((x) => <option key={x}>{x}</option>)}</select></label>

  const go = () => a.run(async () => {
    if (!photo) throw new Error(t('Add a photo of your face.', 'आफ्नो फोटो राख्नुहोस्।'))
    if (!mobile(v.phone) || !mobile(v.emergency_contact_phone)) throw new Error(t('Enter 10-digit Nepal mobile numbers that start with 96, 97 or 98.', '९६, ९७ वा ९८ बाट सुरु हुने १० अंकको मोबाइल नम्बर राख्नुहोस्।'))
    if (!goodPin(v.pin)) throw new Error(t('Choose a code of at least 6 characters that is not a simple pattern.', 'कम्तीमा ६ अक्षरको, सजिलै अनुमान नहुने कोड राख्नुहोस्।'))
    if (v.pin !== v.pin2) throw new Error(t('The two codes are different.', 'दुई कोड मिलेनन्।'))
    // The app says that location works only after the phone has really given one.
    await new Promise<void>((ok, no) => navigator.geolocation
      ? navigator.geolocation.getCurrentPosition(() => ok(), () => no(new Error(t('Turn on location and allow it for this app, then try again.', 'लोकेसन खोली यो एपलाई अनुमति दिनुहोस् र फेरि प्रयास गर्नुहोस्।'))), { timeout: 20_000, maximumAge: 60_000 })
      : no(new Error(t('This device has no location.', 'यो यन्त्रमा लोकेसन छैन।'))))
    const d = await call('rescue-registration-api', { ...v, pin2: undefined, profile_photo_data_url: photo, tracking_terms_accepted: terms, location_permission_confirmed: true, device_label: deviceLabel() }, '', 60_000)
    await f.signIn(d.device_token, d.device_id)
  })

  return (
    <form onSubmit={(e) => { e.preventDefault(); void go() }}>
      {input('team_code', t('Team code', 'टोली कोड'), { autoComplete: 'off' })}
      {input('name', t('Full name', 'पूरा नाम'), { autoComplete: 'name', minLength: 2 })}
      {input('phone', t('Mobile number', 'मोबाइल नम्बर'), { inputMode: 'tel', autoComplete: 'tel' })}
      {input('pin', t('Choose a rescuer code (6 or more)', 'उद्धारकर्मी कोड छान्नुहोस् (६ वा बढी)'), { type: 'password', autoComplete: 'new-password' })}
      {input('pin2', t('Rescuer code again', 'कोड फेरि'), { type: 'password', autoComplete: 'new-password' })}
      {input('address', t('Address', 'ठेगाना'), { autoComplete: 'street-address' })}
      {options('deployment_district', t('Deployment district', 'खटिने जिल्ला'), districts)}
      {options('blood_group', t('Blood group', 'रक्त समूह'), BLOOD)}
      {input('emergency_contact_name', t('Emergency contact name', 'आपतकालीन सम्पर्क व्यक्ति'))}
      {input('emergency_contact_phone', t('Emergency contact mobile', 'आपतकालीन सम्पर्क मोबाइल'), { inputMode: 'tel' })}
      {input('email', t('Email (optional)', 'इमेल (ऐच्छिक)'), { type: 'email', required: false, autoComplete: 'email' })}
      <PhotoInput label={photo ? t('Take the photo again', 'फोटो फेरि खिच्नुहोस्') : t('Take a photo of your face', 'आफ्नो फोटो खिच्नुहोस्')} front onPhoto={setPhoto} onError={a.setError} />
      {photo && <img className="photo-preview" src={photo} alt={t('Your photo', 'तपाईंको फोटो')} />}
      <label className="check"><input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} required />
        <span>{t('I agree that Rescue Command sees my location during an active mission or SOS, and that my profile is stored for rescue work.', 'सक्रिय मिसन वा SOS को समयमा Rescue Command ले मेरो स्थान हेर्न र उद्धार कार्यका लागि मेरो विवरण राख्न म सहमत छु।')} <a href="/privacy.html" target="_blank" rel="noreferrer">{t('Privacy policy', 'गोपनीयता नीति')}</a></span></label>
      {a.errorBox}
      <button className="primary" disabled={a.busy}>{a.busy ? t('Please wait…', 'पर्खनुहोस्…') : t('Register', 'दर्ता गर्नुहोस्')}</button>
    </form>
  )
}

export function PhotoInput({ label, front, onPhoto, onError }: { label: string; front?: boolean; onPhoto: (dataUrl: string) => void; onError: (m: string) => void }) {
  return (
    <label className="file-btn">{label}
      <input type="file" accept="image/*" capture={front ? 'user' : 'environment'} onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) compressPhoto(file, front ? 720 : 1280).then(onPhoto, (x) => onError(x.message))
      }} />
    </label>
  )
}
