import { useCallback, useEffect, useRef, useState } from 'react'
import { HttpError, message, type Json } from '../shared/http'
import type { LivePosition, RescuerStatus } from '../shared/types'
import { tracker } from './api'
import { importLegacy } from './legacy'
import { dropPush } from './push'
import { onMission, withPending } from './state'
import { enqueue, getValue, type Kind, listItems, putItem, type QueueItem, removeItems, setValue } from './store'
import { retryDelay, sync } from './sync'

interface Session { token: string; device_id: string }
const FIX_EVERY = 15_000, FRESH_FIX = 120_000

async function batteryLevel(): Promise<number | undefined> {
  try {
    const n = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> }
    return n.getBattery ? Math.round((await n.getBattery()).level * 100) : undefined
  } catch { return undefined }
}

export function useField() {
  const [boot, setBoot] = useState<'loading' | 'signed_out' | 'ready' | 'no_storage'>('loading')
  const [status, setStatus] = useState<RescuerStatus | null>(null)
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [online, setOnline] = useState(navigator.onLine)
  const [notice, setNotice] = useState('')
  const [gpsError, setGpsError] = useState('')
  const [lastFix, setLastFix] = useState<LivePosition | null>(null)
  const [route, setRoute] = useState<LivePosition[]>([])
  const [keepAwake, setAwake] = useState(() => localStorage.getItem('rr_keep_awake_v1') !== '0')
  const [lowData, setLow] = useState(() => localStorage.getItem('rr_low_data_v1') === '1')
  const session = useRef<Session | null>(null)
  const current = useRef<RescuerStatus | null>(null)
  const failures = useRef(0), timer = useRef(0), low = useRef(lowData), fix = useRef<LivePosition | null>(null)
  low.current = lowData

  const reload = useCallback(async () => {
    if (session.current) setQueue(await listItems(session.current.device_id))
  }, [])

  const signedOut = useCallback(async (why: string) => {
    session.current = null
    await setValue('session', null)
    await setValue('status', null)
    fix.current = null
    current.current = null
    setStatus(null); setQueue([]); setRoute([]); setLastFix(null); setBoot('signed_out'); setNotice(why)
  }, [])

  const refresh = useCallback(async () => {
    const s = session.current
    if (!s) return
    try {
      const d = (await tracker({ action: 'status' }, s.token)) as unknown as RescuerStatus
      if (session.current !== s) return
      current.current = d
      setStatus(d); setOnline(true); setBoot('ready')
      await setValue('status', d)
    } catch (e) {
      if (session.current !== s) return
      if (e instanceof HttpError && e.status === 401) await signedOut('You were signed out. Sign in again. Unsent records stay on this phone.')
      else if (e instanceof HttpError && e.status === 0) setOnline(false)
      else setNotice(message(e))
    }
  }, [signedOut])

  const flush = useCallback(async (sosOnly = false) => {
    const work = async () => {
      const s = session.current
      if (!s) return
      clearTimeout(timer.current)
      const before = await listItems(s.device_id)
      const due = before.filter((i) => i.state === 'queued' && (!sosOnly || i.kind === 'SOS'))
      if (!due.length) { await reload(); return }
      const stop = await sync(due, {
        send: (body, kind) => tracker(body, s.token, kind === 'MEDIA' ? 90_000 : 20_000),
        save: putItem,
        // The answer to a mission step holds the new state. Taking it here keeps tracking on
        // when the connection drops before the next status request.
        accepted: async (_, d) => {
          const now = current.current
          if (!d.operational_status || !now || session.current !== s) return
          const next = { ...now, operational_status: d.operational_status, mission_status: d.mission_status, sos_status: d.sos_status, active_mission_id: d.active_mission_id }
          current.current = next
          setStatus(next)
          await setValue('status', next)
        },
        remove: removeItems,
      })
      if (session.current !== s) return
      if (stop === 'signed_out') { await signedOut('You were signed out. Sign in again. Unsent records stay on this phone.'); return }
      setOnline(stop !== 'offline')
      const left = await listItems(s.device_id)
      setQueue(left)
      failures.current = stop === 'done' ? 0 : failures.current + 1
      // Records can arrive while a pass runs, so look at what is left now and not at how the pass ended.
      if (left.some((i) => i.state === 'queued' && i.kind !== 'GPS') || stop !== 'done') {
        timer.current = window.setTimeout(() => void flush(), stop === 'done' ? 300 : retryDelay(failures.current, left.some((i) => i.kind === 'SOS')))
      }
      if (stop === 'done' && due.some((i) => i.kind !== 'GPS')) await refresh()
    }
    // One tab sends at a time. An SOS does not wait for its turn behind a slow photo upload:
    // sending it twice is harmless, because the server stores each record id once.
    if (navigator.locks && !sosOnly) await navigator.locks.request('rescuegrid-sync', { ifAvailable: true }, async (lock) => { if (lock) await work() })
    else await work()
  }, [refresh, reload, signedOut])

  /** Saves first, then sends. The caller learns only that the phone has it. */
  const record = useCallback(async (kind: Kind, body: Json, saved?: string) => {
    const s = session.current
    if (!s) return false
    try {
      await enqueue(kind, s.device_id, { captured_at: new Date().toISOString(), battery: await batteryLevel(), ...body })
    } catch {
      // Storage is full or blocked. Sending directly is then the only way left.
      try {
        await tracker({ captured_at: new Date().toISOString(), client_event_id: crypto.randomUUID(), ...body }, s.token)
        await refresh()
        return true
      } catch (e) {
        setNotice(kind === 'SOS' ? 'SOS WAS NOT SAVED AND NOT SENT. Call for help by phone now.' : `Not saved and not sent: ${message(e)}`)
        return false
      }
    }
    if (saved) setNotice(saved)
    await reload()
    void flush(kind === 'SOS')
    return true
  }, [flush, refresh, reload])

  /** The last position, but only while it still says where the rescuer is. */
  const freshPosition = useCallback((): Json => {
    const p = fix.current
    return p && Date.now() - new Date(p.captured_at).getTime() < FRESH_FIX ? { latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy } : {}
  }, [])

  const addFix = useCallback(async (pos: GeolocationPosition, force = false) => {
    const s = session.current
    const p: LivePosition = { latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, captured_at: new Date(Math.min(pos.timestamp, Date.now())).toISOString() }
    const before = fix.current
    setGpsError('')
    if (before && before.captured_at >= p.captured_at) return
    if (!force && before && new Date(p.captured_at).getTime() - new Date(before.captured_at).getTime() < (low.current ? 60_000 : FIX_EVERY)) return
    fix.current = p
    setLastFix(p)
    setRoute((r) => [...r.slice(-999), p])
    if (!s) return
    await enqueue('GPS', s.device_id, { latitude: p.latitude, longitude: p.longitude, accuracy: p.accuracy, recorded_at: p.captured_at, battery: await batteryLevel(), event_type: 'location', offline: !navigator.onLine }, crypto.randomUUID(), p.captured_at)
      .catch(() => setNotice('This phone cannot store positions. Free some storage.'))
    await reload()
  }, [reload])

  const locate = useCallback(() => new Promise<boolean>((ok) => {
    if (!navigator.geolocation) { setGpsError('This device has no location'); ok(false); return }
    navigator.geolocation.getCurrentPosition(
      (p) => { void addFix(p, true).then(() => { void flush(); ok(true) }) },
      (e) => { setGpsError(e.message || 'Location is off'); ok(false) },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 })
  }), [addFix, flush])

  const signIn = useCallback(async (token: string, device_id: string) => {
    session.current = { token, device_id }
    await setValue('session', session.current)
    setNotice('')
    await reload()
    await refresh()
    void flush()
  }, [flush, refresh, reload])

  const signOut = useCallback(async () => {
    const s = session.current
    if (!s) return
    await dropPush().catch(() => {})
    await tracker({ action: 'logout' }, s.token).catch(() => {})
    await signedOut('')
  }, [signedOut])

  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        await navigator.storage?.persist?.().catch(() => false)
        let s = await getValue<Session>('session')
        if (!s && (await importLegacy())) s = await getValue<Session>('session')
        if (gone) return
        if (!s) { setBoot('signed_out'); return }
        session.current = s
        // Offline start: the last known state, with the capture times that belong to it.
        const cached = await getValue<RescuerStatus>('status')
        if (cached) { current.current = cached; setStatus(cached); setBoot('ready') }
        await reload()
        await refresh()
        await flush()
      } catch { if (!gone) setBoot('no_storage') }
    })()
    return () => { gone = true; clearTimeout(timer.current) }
  }, [flush, refresh, reload])

  const view = status && withPending(status, queue)
  const sosOpen = Boolean(status && ['raised', 'acknowledged'].includes(status.sos_status)) || queue.some((i) => i.kind === 'SOS')
  const approved = view?.approval_status === 'approved'
  const tracking = Boolean(view && ((approved && onMission(view)) || sosOpen))
  const waiting = view?.approval_status === 'pending' || sosOpen

  useEffect(() => {
    if (boot !== 'ready') return
    const poll = setInterval(() => void refresh(), waiting ? 10_000 : lowData ? 120_000 : 30_000)
    const send = setInterval(() => void flush(), lowData && !sosOpen ? 120_000 : 30_000)
    const back = () => { if (navigator.onLine) { failures.current = 0; void flush().then(refresh) } else setOnline(false) }
    const seen = () => { if (document.visibilityState === 'visible') back() }
    addEventListener('online', back); addEventListener('offline', back); document.addEventListener('visibilitychange', seen)
    return () => { clearInterval(poll); clearInterval(send); removeEventListener('online', back); removeEventListener('offline', back); document.removeEventListener('visibilitychange', seen) }
  }, [boot, flush, lowData, refresh, sosOpen, waiting])

  useEffect(() => {
    if (!tracking || !navigator.geolocation) return
    const id = navigator.geolocation.watchPosition((p) => void addFix(p),
      (e) => setGpsError(e.code === 1 ? 'Location permission is off' : e.message || 'Location is off'),
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [tracking, addFix])

  // A web app records only while it is on the screen, so the screen must not switch itself off during a mission.
  useEffect(() => {
    if (!tracking || !keepAwake || !navigator.wakeLock) return
    let lock: WakeLockSentinel | null = null, ended = false
    const hold = () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return
      navigator.wakeLock.request('screen').then((l) => { if (ended) void l.release(); else lock = l }, () => { /* The phone refuses when the battery is low. */ })
    }
    hold()
    document.addEventListener('visibilitychange', hold)
    return () => { ended = true; document.removeEventListener('visibilitychange', hold); void lock?.release() }
  }, [tracking, keepAwake])

  const sos = useCallback(async () => {
    const ok = await record('SOS', { action: 'sos', ...freshPosition() })
    void locate()
    return ok
  }, [freshPosition, locate, record])

  return {
    boot, status: view, queue, online, notice, setNotice, gpsError, lastFix, route, tracking, lowData, keepAwake,
    setKeepAwake: (v: boolean) => { localStorage.setItem('rr_keep_awake_v1', v ? '1' : '0'); setAwake(v) },
    setLowData: (v: boolean) => { localStorage.setItem('rr_low_data_v1', v ? '1' : '0'); setLow(v) },
    token: () => session.current?.token || '', record, freshPosition, sos, locate, flush, refresh, signIn, signOut,
    retry: async (i: QueueItem) => { await putItem({ ...i, state: 'queued', error: undefined }); await reload(); void flush() },
    discard: async (i: QueueItem) => { await removeItems([i.id]); await reload() },
  }
}
export type Field = ReturnType<typeof useField>
