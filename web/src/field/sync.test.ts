import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { HttpError, type Json } from '../shared/http'
import type { RescuerStatus } from '../shared/types'
import { importLegacy } from './legacy'
import { gpsHealth, sosView, withPending } from './state'
import { enqueue, getValue, type Kind, listItems, putItem, removeItems } from './store'
import { GPS_BATCH, plan, retryDelay, sync, type SyncDeps } from './sync'

let me = ''
beforeEach(() => { me = crypto.randomUUID() })
const deps = (send: SyncDeps['send']): SyncDeps => ({ send, save: putItem, remove: removeItems })
const status = (s: Partial<RescuerStatus> = {}) => ({ ok: true, device_id: me, rescuer_name: 'A', approval_status: 'approved', operational_status: 'available', safety_status: 'safe_confirmed', sos_status: 'none', ...s }) as RescuerStatus

describe('unsent records', () => {
  it('are encrypted on disk', async () => {
    await enqueue('MESSAGE', me, { message: 'secret place' })
    const db = await new Promise<IDBDatabase>((ok) => { const r = indexedDB.open('rescuegrid-field'); r.onsuccess = () => ok(r.result) })
    const raw = await new Promise<Json[]>((ok) => { const r = db.transaction('queue').objectStore('queue').getAll(); r.onsuccess = () => ok(r.result) })
    const row = raw.find((x) => x.owner === me)!
    expect(row.body).toBeUndefined()
    expect(new TextDecoder().decode(row.data)).not.toContain('secret')
    expect((await listItems(me))[0].body.message).toBe('secret place')
  })
  it('belong to one rescuer', async () => {
    await enqueue('MESSAGE', me, { message: 'x' })
    expect(await listItems('someone else')).toEqual([])
  })
})

describe('sending', () => {
  it('sends SOS first, then mission steps in order, then positions together', async () => {
    for (const [k, b] of [['GPS', { n: 1 }], ['EVENT', { action: 'start' }], ['GPS', { n: 2 }], ['MEDIA', {}], ['EVENT', { action: 'safe' }], ['SOS', { action: 'sos' }]] as [Kind, Json][]) await enqueue(k, me, b)
    const sent: Json[] = []
    expect(await sync(await listItems(me), deps(async (b) => { sent.push(b); return {} }))).toBe('done')
    expect(sent.map((b) => b.action || 'media')).toEqual(['sos', 'start', 'safe', 'location', 'media'])
    expect(sent[3].points).toHaveLength(2)
    expect(await listItems(me)).toEqual([])
  })
  it('keeps every record when there is no connection', async () => {
    await enqueue('SOS', me, { action: 'sos' }); await enqueue('EVENT', me, { action: 'safe' })
    expect(await sync(await listItems(me), deps(async () => { throw new HttpError(0, 'network', 'x') }))).toBe('offline')
    expect((await listItems(me)).map((i) => [i.kind, i.state, i.attempts])).toEqual([['SOS', 'queued', 1], ['EVENT', 'queued', 0]])
  })
  it('does not lose positions that arrive while others are being sent', async () => {
    await enqueue('GPS', me, { n: 1 })
    await sync(await listItems(me), deps(async () => { await enqueue('GPS', me, { n: 2 }); return {} }))
    expect((await listItems(me)).map((i) => i.body.n)).toEqual([2])
  })
  it('sets a refused record aside and sends the ones behind it', async () => {
    await enqueue('CHECK_IN', me, { bad: true }); await enqueue('MESSAGE', me, { message: 'ok' })
    await sync(await listItems(me), deps(async (b) => { if (b.bad) throw new HttpError(400, 'invalid_field', 'no'); return {} }))
    expect((await listItems(me)).map((i) => [i.kind, i.state, i.error])).toEqual([['CHECK_IN', 'rejected', 'no']])
  })
  it('never gives up an SOS', async () => {
    await enqueue('SOS', me, { action: 'sos' })
    for (const code of [400, 403, 500]) await sync(await listItems(me), deps(async () => { throw new HttpError(code, 'x', 'x') }))
    expect((await listItems(me))[0]).toMatchObject({ state: 'queued', attempts: 3 })
  })
  it('stops without marking records when the sign-in ended', async () => {
    await enqueue('EVENT', me, { action: 'safe' })
    expect(await sync(await listItems(me), deps(async () => { throw new HttpError(401, 'x', 'x') }))).toBe('signed_out')
    expect((await listItems(me))[0]).toMatchObject({ state: 'queued', attempts: 0 })
  })
  it('repeats a record under the same id', async () => {
    const i = await enqueue('SOS', me, { action: 'sos' }), ids: string[] = []
    for (let n = 0; n < 2; n++) await sync(await listItems(me), deps(async (b) => { ids.push(b.client_event_id); if (!n) throw new HttpError(0, 'network', ''); return {} }))
    expect(ids).toEqual([i.id, i.id])
  })
  it('splits long tracks', async () => {
    const one = await enqueue('GPS', me, {})
    expect(plan(Array.from({ length: GPS_BATCH + 1 }, (_, n) => ({ ...one, id: String(n), seq: n }))).map((g) => g.length)).toEqual([GPS_BATCH, 1])
  })
  it('retries an SOS every few seconds and other records less often', () => {
    expect(retryDelay(9, true, 0.5)).toBe(5000)
    expect(retryDelay(9, false, 0.5)).toBe(120_000)
  })
})

describe('what the rescuer sees', () => {
  it('shows a saved SOS as not sent, until the server answers', async () => {
    const q = [await enqueue('SOS', me, { action: 'sos' })]
    expect(sosView(status(), q)).toBe('saved')
    expect(sosView(status({ sos_status: 'raised' }), [])).toBe('received')
    expect(sosView(status({ sos_status: 'acknowledged' }), [])).toBe('acknowledged')
  })
  it('shows saved mission steps together with their pending mark', async () => {
    const q = [await enqueue('EVENT', me, { action: 'start' }), await enqueue('EVENT', me, { action: 'returning' })]
    expect(withPending(status(), q)).toMatchObject({ operational_status: 'returning', pending: ['start', 'returning'] })
  })
  it('never calls an old position live', () => {
    const now = Date.now()
    expect([0, 179, 181, 601].map((s) => gpsHealth(true, now - s * 1000, '', now))).toEqual(['LIVE', 'LIVE', 'DELAYED', 'LOST'])
    expect(gpsHealth(true, now, 'off')).toBe('OFF')
    expect(gpsHealth(false, now, '')).toBe('STANDBY')
  })
})

describe('change from the previous Responder page', () => {
  it('keeps the sign-in and unsent positions, also when it is interrupted', async () => {
    const at = '2026-09-01T01:02:03.000Z', m = new Map([['rr_field_device_v8', JSON.stringify({ token: 'tok', device_id: me })], ['rr_gps_queue_v8', JSON.stringify([{ recorded_at: at, latitude: 27.7, longitude: 85.3 }])]])
    const s = { getItem: (k: string) => m.get(k) ?? null, removeItem: () => {} } as unknown as Storage
    expect(await importLegacy(s)).toBe('tok')
    await importLegacy(s)
    expect(await getValue('session')).toEqual({ token: 'tok', device_id: me })
    expect((await listItems(me)).map((i) => [i.kind, i.capturedAt, i.body.offline])).toEqual([['GPS', at, true]])
  })
})
