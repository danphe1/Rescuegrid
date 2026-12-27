import { HttpError, type Json } from '../shared/http'
import type { Kind, QueueItem } from './store'

const PRIORITY: Record<Kind, number> = { SOS: 0, EVENT: 1, CHECK_IN: 2, MESSAGE: 2, REPORT: 2, GPS: 3, MEDIA: 4 }
export const GPS_BATCH = 200

/** SOS first, then mission steps, then the rest. Each group keeps its order of capture. Position points travel together. */
export function plan(items: QueueItem[]): QueueItem[][] {
  const due = items.filter((i) => i.state === 'queued').sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || a.seq - b.seq)
  const out: QueueItem[][] = []
  for (const i of due) {
    const last = out.at(-1)
    if (i.kind === 'GPS' && last?.[0].kind === 'GPS' && last.length < GPS_BATCH) last.push(i)
    else out.push([i])
  }
  return out
}

export type SyncStop = 'done' | 'offline' | 'signed_out' | 'busy_server'
export interface SyncDeps {
  send(body: Json, kind: Kind): Promise<Json>
  save(item: QueueItem): Promise<void>
  remove(ids: string[]): Promise<void>
  accepted?(items: QueueItem[], answer: Json): Promise<void>
}

/**
 * Sends what is waiting. A record leaves the phone only after the server confirms it.
 * A record that the server refuses is kept and shown to the rescuer, and does not block the ones behind it.
 */
export async function sync(items: QueueItem[], deps: SyncDeps): Promise<SyncStop> {
  let serverErrors = 0
  for (const group of plan(items)) {
    const kind = group[0].kind
    const body = kind === 'GPS' ? { action: 'location', points: group.map((i) => i.body) } : group[0].body
    try {
      const answer = await deps.send(body, kind)
      await deps.accepted?.(group, answer)
      await deps.remove(group.map((i) => i.id))
    } catch (e) {
      const err = e instanceof HttpError ? e : new HttpError(0, 'unknown', e instanceof Error ? e.message : 'Sync failed')
      const retry = err.status === 0 || err.status === 429 || err.status >= 500 || err.status === 408 || err.code === 'not_approved'
      if (err.status !== 401) {
        // An SOS is never given up, whatever the server answers.
        const state = retry || kind === 'SOS' ? 'queued' : 'rejected'
        for (const i of group) await deps.save({ ...i, attempts: i.attempts + 1, state, error: err.message })
      }
      if (err.status === 0) return 'offline'
      if (err.status === 401) return 'signed_out'
      if (retry && err.code !== 'not_approved' && ++serverErrors >= 3) return 'busy_server'
    }
  }
  return serverErrors ? 'busy_server' : 'done'
}

/** Wait before the next try, with some spread so that many phones do not return at the same moment. */
export function retryDelay(failures: number, sosWaiting: boolean, random = Math.random()): number {
  const base = sosWaiting ? 5_000 : Math.min(120_000, 5_000 * 2 ** Math.min(failures, 5))
  return Math.round(base * (0.8 + random * 0.4))
}
