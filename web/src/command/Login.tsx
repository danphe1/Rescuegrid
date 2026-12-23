import { useState } from 'react'
import { useAction } from '../field/ui'
import { useInstall } from '../shared/install'
import { enroll, login, logout, recover, session, setPassword, verifyCode } from './api'

const Frame = ({ title, children }: { title: string; children: React.ReactNode }) =>
  <div className="cc-auth"><section><div className="cc-logo">NS</div><small>NEPAL SCOUTS</small><h1>{title}</h1>{children}</section></div>

export function Login({ ready, note }: { ready: () => void; note: string }) {
  const [email, setEmail] = useState(''), [password, setPw] = useState(''), [keep, setKeep] = useState(false), [sent, setSent] = useState(''), a = useAction(), app = useInstall()
  return (
    <Frame title="Rescue Command">
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await login(email, password, keep); ready() }) }}>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" required /></label>
        <label className="cc-check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />Keep me signed in on this computer</label>
        {(a.error || note) && <div className="cc-error" role="alert">{a.error || note}</div>}{sent && <div className="cc-ok" role="status">{sent}</div>}
        <button className="cc-primary" disabled={a.busy}>{a.busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <button type="button" className="cc-link" disabled={a.busy} onClick={() => void a.run(async () => { if (!email) throw new Error('Enter your email first.'); await recover(email); setSent('If this email has an account, a link to set a new password is on its way.') })}>Forgot password?</button>
      {app.way === 'button' && <button type="button" className="cc-link" onClick={() => void app.install()}>Install Rescue Command on this device</button>}
    </Frame>
  )
}

export function NewPassword({ ready }: { ready: () => void }) {
  const [pw, setPw] = useState(''), a = useAction()
  return (
    <Frame title="Set your password">
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { if (pw.length < 12) throw new Error('Use at least 12 characters.'); await setPassword(pw); ready() }) }}>
        <label>New password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" required /></label>
        {a.errorBox}<button className="cc-primary" disabled={a.busy}>Save password</button>
      </form>
    </Frame>
  )
}

/** Second sign-in step. People without an authenticator set one up here. */
export function Mfa({ ready, cancel }: { ready: () => void; cancel: () => void }) {
  const factor = session()?.factors.find((f) => f.status === 'verified')
  return (
    <Frame title="Confirm it is you">
      {factor ? <CodeForm factorId={factor.id} done={ready} text="Enter the 6-digit code from your authenticator app." /> : <Enroll done={ready} />}
      <button type="button" className="cc-link" onClick={() => void logout().then(cancel)}>Sign in with another account</button>
    </Frame>
  )
}
function CodeForm({ factorId, done, text }: { factorId: string; done: () => void; text: string }) {
  const [code, setCode] = useState(''), a = useAction()
  return (
    <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await verifyCode(factorId, code); done() }) }}>
      <p>{text}</p><label>Code<input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} required /></label>
      {a.errorBox}<button className="cc-primary" disabled={a.busy}>Confirm</button>
    </form>
  )
}
export function Enroll({ done }: { done: () => void }) {
  const [f, setF] = useState<{ id: string; qr: string; secret: string } | null>(null), a = useAction()
  if (!f) return <><p>Protect this account with an authenticator app, such as Google Authenticator.</p>{a.errorBox}<button type="button" className="cc-primary" disabled={a.busy} onClick={() => void a.run(async () => setF(await enroll()))}>Set up authenticator</button></>
  return (
    <>
      <img className="cc-qr" alt="QR code for the authenticator app" src={f.qr.startsWith('data:') ? f.qr : `data:image/svg+xml;utf8,${encodeURIComponent(f.qr)}`} />
      <p>Or type this key: <code>{f.secret}</code></p>
      <CodeForm factorId={f.id} done={done} text="Scan the picture, then enter the code that the app shows." />
    </>
  )
}
