/**
 * Everything the phone must not lose: the sign-in token, the last known status and all unsent records.
 * Contents are encrypted with a key that the browser does not export. This protects a copied
 * browser profile. It does not protect against code that runs inside this page.
 */
import type { Json } from '../shared/http'

export type Kind = 'SOS' | 'EVENT' | 'CHECK_IN' | 'MESSAGE' | 'REPORT' | 'GPS' | 'MEDIA'
export interface QueueItem {
  id: string
  kind: Kind
  owner: string
  capturedAt: string
  /** Order of capture. Two records of the same millisecond keep their order. */
  seq: number
  attempts: number
  state: 'queued' | 'rejected'
  error?: string
  body: Json
}
type Stored = Omit<QueueItem, 'body'> & { iv: Uint8Array; data: ArrayBuffer }

let opening: Promise<IDBDatabase> | null = null
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('rescuegrid-field', 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('kv')
      r.result.createObjectStore('queue', { keyPath: 'id' })
    }
    r.onsuccess = () => {
      r.result.onversionchange = () => { r.result.close(); opening = null }
      r.result.onclose = () => { opening = null }
      ok(r.result)
    }
    r.onerror = () => no(r.error)
  }).catch((e) => { opening = null; throw e })
  return opening
}

async function run<T>(store: 'kv' | 'queue', mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const d = await open()
  return new Promise((ok, no) => {
    // "strict" makes the browser write to disk before it reports success. An SOS must survive a dead battery.
    const tx = d.transaction(store, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' })
    const r = work(tx.objectStore(store))
    tx.oncomplete = () => ok((r ? r.result : undefined) as T)
    tx.onerror = tx.onabort = () => no(tx.error)
  })
}

let keyLoad: Promise<CryptoKey> | null = null
function key(): Promise<CryptoKey> {
  keyLoad ??= (async () => {
    const saved = await run<CryptoKey | undefined>('kv', 'readonly', (s) => s.get('key'))
    if (saved) return saved
    const fresh = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    // Another tab may have created the key a moment ago. The first one wins.
    await run('kv', 'readwrite', (s) => { s.get('key').onsuccess = function () { if (!this.result) s.put(fresh, 'key') } })
    return run<CryptoKey>('kv', 'readonly', (s) => s.get('key'))
  })().catch((e) => { keyLoad = null; throw e })
  return keyLoad
}
async function seal(v: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  return { iv, data: await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(), new TextEncoder().encode(JSON.stringify(v))) }
}
async function unseal<T>(b: { iv: Uint8Array; data: ArrayBuffer }): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.iv as BufferSource }, await key(), b.data)
  return JSON.parse(new TextDecoder().decode(plain)) as T
}

export async function getValue<T>(name: string): Promise<T | null> {
  const b = await run<{ iv: Uint8Array; data: ArrayBuffer } | undefined>('kv', 'readonly', (s) => s.get('v:' + name))
  return b ? unseal<T>(b) : null
}
export async function setValue(name: string, v: unknown): Promise<void> {
  if (v === null) await run('kv', 'readwrite', (s) => { s.delete('v:' + name) })
  else { const b = await seal(v); await run('kv', 'readwrite', (s) => { s.put(b, 'v:' + name) }) }
}

let lastSeq = 0
const nextSeq = () => (lastSeq = Math.max(lastSeq + 1, Date.now() * 100))

export async function putItem(item: QueueItem): Promise<void> {
  const { body, ...open } = item
  const stored: Stored = { ...open, ...(await seal(body)) }
  await run('queue', 'readwrite', (s) => { s.put(stored) })
}
export async function enqueue(kind: Kind, owner: string, body: Json, id: string = crypto.randomUUID(), capturedAt = new Date().toISOString()): Promise<QueueItem> {
  const item: QueueItem = { id, kind, owner, capturedAt, seq: nextSeq(), attempts: 0, state: 'queued', body: { ...body, client_event_id: id } }
  await putItem(item)
  return item
}
/** Records of the signed-in rescuer only. A record that cannot be read is skipped, so it cannot block the others. */
export async function listItems(owner: string): Promise<QueueItem[]> {
  const rows = (await run<Stored[]>('queue', 'readonly', (s) => s.getAll())).filter((r) => r.owner === owner)
  const items = await Promise.all(rows.map(async ({ iv, data, ...r }) => {
    try { return { ...r, body: await unseal<Json>({ iv, data }) } } catch { return null }
  }))
  return items.filter((i): i is QueueItem => i !== null).sort((a, b) => a.seq - b.seq)
}
export async function removeItems(ids: string[]): Promise<void> {
  if (ids.length) await run('queue', 'readwrite', (s) => { ids.forEach((id) => s.delete(id)) })
}
