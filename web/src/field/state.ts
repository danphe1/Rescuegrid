import type { RescuerStatus } from '../shared/types'
import type { QueueItem } from './store'

export type SosView = 'none' | 'saved' | 'received' | 'acknowledged' | 'resolved'

export const onMission = (s: Pick<RescuerStatus, 'operational_status'>) => s.operational_status === 'on_mission' || s.operational_status === 'returning'

/** What the rescuer did is shown at once, together with the fact that Command does not have it yet. */
export function withPending(status: RescuerStatus, queue: QueueItem[]): RescuerStatus & { pending: string[] } {
  const next = { ...status, pending: [] as string[] }
  for (const i of queue) {
    if (i.kind !== 'EVENT' || i.state !== 'queued') continue
    const a = String(i.body.action)
    if (a === 'en_route' && !onMission(next)) next.operational_status = 'en_route'
    else if (a === 'start') next.operational_status = 'on_mission'
    else if (a === 'returning' && onMission(next)) next.operational_status = 'returning'
    else if (a === 'end') next.operational_status = 'off_duty'
    else if (a !== 'safe') continue
    next.pending.push(a)
  }
  return next
}

/** "received" needs an answer from the server. Saving on the phone is never shown as delivery. */
export function sosView(status: RescuerStatus | null, queue: QueueItem[]): SosView {
  if (queue.some((i) => i.kind === 'SOS')) return 'saved'
  const s = status?.sos_status
  return s === 'raised' ? 'received' : s === 'acknowledged' ? 'acknowledged' : s === 'resolved' ? 'resolved' : 'none'
}

export type GpsHealth = 'STANDBY' | 'LIVE' | 'DELAYED' | 'LOST' | 'OFF' | 'WAITING'
export function gpsHealth(expected: boolean, lastFix: number | null, error: string, now = Date.now()): GpsHealth {
  if (!expected) return 'STANDBY'
  if (error) return 'OFF'
  if (lastFix === null) return 'WAITING'
  const age = now - lastFix
  return age <= 180_000 ? 'LIVE' : age <= 600_000 ? 'DELAYED' : 'LOST'
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86_400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86_400)} d`
}
