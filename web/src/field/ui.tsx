import { useState } from 'react'
import { message } from '../shared/http'

export const Page = ({ title, children }: { title: string; children: React.ReactNode }) =>
  <section className="live-page"><p className="eyebrow">NEPAL SCOUTS RESCUE</p><h1>{title}</h1>{children}</section>
export const Card = ({ children }: { children: React.ReactNode }) => <section className="live-card">{children}</section>
export const Detail = ({ k, v }: { k: string; v?: React.ReactNode }) => <div className="detail"><span>{k}</span><b>{v || '—'}</b></div>
export const initials = (n: string) => n.split(/\s+/).map((x) => x[0]).join('').slice(0, 2).toUpperCase()

/** Runs an action once at a time and shows its real outcome. */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false
    setBusy(true); setError('')
    try { await work(); return true } catch (e) { setError(message(e)); return false } finally { setBusy(false) }
  }
  return { busy, error, setError, run, errorBox: error ? <div className="error-box" role="alert">{error}</div> : null }
}
