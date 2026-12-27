import type { CommandDevice, Role } from '../shared/types'

const RANK: Role[] = ['viewer', 'dispatcher', 'incident_commander', 'org_admin', 'platform_admin']
export const can = (have: Role | undefined, need: Role) => RANK.indexOf(have ?? 'viewer') >= RANK.indexOf(need)
export const ROLES = RANK

export const OP: Record<string, string> = { available: 'Available', alerted: 'Alerted', en_route: 'En route', on_mission: 'In mission', returning: 'Returning', off_duty: 'Off duty' }
export const time = (v?: string | null) => (v ? new Date(v).toLocaleString() : '—')
export const words = (v: string) => v.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())
export function since(v?: string | null, now = Date.now()): string {
  if (!v) return 'never'
  const s = Math.max(0, Math.round((now - new Date(v).getTime()) / 1000))
  return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 172_800 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86_400)} days ago`
}
/** One label for each card. The most urgent fact wins. */
export function pill(d: CommandDevice): { text: string; tone: 'sos' | 'late' | 'in' | 'ret' | 'idle' } {
  if (d.sos) return { text: d.sos_status === 'acknowledged' ? 'SOS ACKNOWLEDGED' : 'SOS', tone: 'sos' }
  if (d.approval_status !== 'approved') return { text: d.approval_status === 'hold' ? 'ON HOLD' : d.approval_status === 'pending' ? 'NEEDS APPROVAL' : 'REVOKED', tone: 'late' }
  if (d.safety_status === 'safe_overdue') return { text: 'SAFETY CHECK OVERDUE', tone: 'late' }
  if (d.operational_status === 'on_mission') return { text: 'IN MISSION', tone: 'in' }
  if (d.operational_status === 'returning') return { text: 'RETURNING', tone: 'ret' }
  return { text: (OP[d.operational_status] || '').toUpperCase(), tone: 'idle' }
}
export const active = (d: CommandDevice) => Boolean(d.active_mission_id)
export const COLORS = ['#7a26a7', '#0b6ea8', '#07803d', '#b45309', '#c0264f', '#0f766e', '#4338ca', '#9f1239', '#3f6212', '#334155']

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

let audio: AudioContext | null = null
/** Browsers allow sound only after a click, so the sign-in click unlocks it. */
export const unlockSound = () => { try { audio ??= new AudioContext(); void audio.resume() } catch { audio = null } }
export const soundReady = () => audio?.state === 'running'
export function alarm() {
  if (!audio || audio.state !== 'running') return
  for (let i = 0; i < 4; i++) {
    const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.35
    o.frequency.value = i % 2 ? 660 : 990; g.gain.setValueAtTime(0.25, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.3)
    o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.3)
  }
}
