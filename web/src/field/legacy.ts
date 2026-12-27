import { enqueue, setValue } from './store'
import type { Json } from '../shared/http'

const DEVICE = 'rr_field_device_v8', QUEUE = 'rr_gps_queue_v8'

/** Takes over the sign-in and the unsent positions of the previous Responder page, so nobody has to sign in again. */
export async function importLegacy(storage: Storage = localStorage): Promise<string | null> {
  const read = (k: string) => { try { return JSON.parse(storage.getItem(k) || 'null') } catch { return null } }
  const old = read(DEVICE) as Json | null
  if (!old?.token || !old.device_id) return null
  const points = read(QUEUE)
  for (const p of Array.isArray(points) ? points as Json[] : []) {
    // The id comes from the capture time, so an import that is interrupted and repeated adds nothing twice.
    if (p?.recorded_at) await enqueue('GPS', old.device_id, { ...p, offline: true }, `legacy-${old.device_id}-${p.recorded_at}`, p.recorded_at)
  }
  await setValue('session', { token: old.token, device_id: old.device_id })
  storage.removeItem(DEVICE)
  storage.removeItem(QUEUE)
  return old.token as string
}
