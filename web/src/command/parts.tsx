import { useState } from 'react'
import { initials } from '../field/ui'

export { initials }
export const Row = ({ k, v }: { k: string; v?: React.ReactNode }) => <div className="cc-row"><span>{k}</span><b>{v || '—'}</b></div>
export const Panel = ({ title, tools, children }: { title: string; tools?: React.ReactNode; children: React.ReactNode }) =>
  <section className="cc-panel"><header><h2>{title}</h2>{tools}</header>{children}</section>
export const Photo = ({ name, src }: { name: string; src?: string }) => (src ? <img className="cc-photo" src={src} alt="" /> : <span className="cc-photo">{initials(name)}</span>)

/** Asks once more, in the page, before a step that affects people. */
export function Confirm({ label, question, onYes, disabled, danger = true }: { label: React.ReactNode; question: string; onYes: () => void; disabled?: boolean; danger?: boolean }) {
  const [ask, setAsk] = useState(false)
  if (!ask) return <button type="button" className={danger ? 'cc-danger' : 'cc-btn'} disabled={disabled} onClick={() => setAsk(true)}>{label}</button>
  return <span className="cc-confirm" role="alertdialog" aria-label={question}>{question} <button type="button" className="cc-danger" disabled={disabled} onClick={() => { setAsk(false); onYes() }}>Yes</button><button type="button" className="cc-btn" onClick={() => setAsk(false)}>No</button></span>
}

export type Fields<K extends string> = Record<K, string>
export function useFields<K extends string>(start: Fields<K>) {
  const [v, setV] = useState(start)
  const text = (k: K, label: string, p: React.InputHTMLAttributes<HTMLInputElement> = {}) => <label>{label}<input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...p} /></label>
  const pick = (k: K, label: string, list: [string, string][], p: React.SelectHTMLAttributes<HTMLSelectElement> = {}) => <label>{label}<select value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...p}>{list.map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select></label>
  const area = (k: K, label: string, p: React.TextareaHTMLAttributes<HTMLTextAreaElement> = {}) => <label className="wide">{label}<textarea maxLength={3000} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} {...p} /></label>
  return { v, setV, text, pick, area, reset: () => setV(start) }
}
