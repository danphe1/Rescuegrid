import { call } from './api'

export type PushState = 'unsupported' | 'off' | 'on' | 'denied' | 'not_configured'
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

const send = (token: string, s: PushSubscription) => call('rescue-push-subscribe', { action: 'subscribe', subscription: s.toJSON() }, token)

/** Reports "on" only when the server has stored this phone's address. Called at each start, because browsers replace addresses. */
export async function pushState(token: string): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if (Notification.permission === 'denied') return 'denied'
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()
  if (!sub) return 'off'
  await send(token, sub)
  return 'on'
}

export async function enablePush(token: string): Promise<PushState> {
  if (!supported()) return 'unsupported'
  if ((await Notification.requestPermission()) !== 'granted') return Notification.permission === 'denied' ? 'denied' : 'off'
  const key = await call('rescue-push-subscribe', { action: 'key' })
  if (!key.configured) return 'not_configured'
  const raw = atob(String(key.public_key).replace(/-/g, '+').replace(/_/g, '/'))
  const reg = await navigator.serviceWorker.ready
  // An address made with an older server key would never receive anything.
  await (await reg.pushManager.getSubscription())?.unsubscribe()
  await send(token, await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) }))
  return 'on'
}

export async function dropPush(): Promise<void> {
  if (supported()) await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe()
}
