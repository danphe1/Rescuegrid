import { AUTH_URL, FUNCTIONS_URL, HttpError, post, PUBLIC_KEY, request, type Json } from '../shared/http'

export interface Session { access_token: string; refresh_token: string; expires_at: number; email: string; factors: { id: string; status: string }[] }
const KEY = 'rr_command_session', ORG = 'rr_command_org'
// Closing the browser signs a coordinator out, unless this computer was marked as their own.
const stores = () => [sessionStorage, localStorage]
let memory: Session | null = null

export function session(): Session | null {
  if (memory) return memory
  for (const s of stores()) { try { const v = JSON.parse(s.getItem(KEY) || 'null'); if (v?.refresh_token) return (memory = v) } catch { /* try the next store */ } }
  return null
}
function save(d: Json, keep = localStorage.getItem(KEY) !== null): Session {
  const old = session()
  const next: Session = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + Number(d.expires_in || 3600) * 1000, email: d.user?.email || old?.email || '', factors: (d.user?.factors ?? old?.factors ?? []).map((f: Json) => ({ id: f.id, status: f.status })) }
  clear()
  memory = next;
  (keep ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(next))
  return next
}
export function clear() { memory = null; stores().forEach((s) => s.removeItem(KEY)) }

const auth = (path: string, body: Json, token?: string, method = 'POST') =>
  request(`${AUTH_URL}${path}`, { method, headers: { apikey: PUBLIC_KEY, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: method === 'DELETE' ? undefined : JSON.stringify(body) })

export async function login(email: string, password: string, keep: boolean) {
  try { return save(await auth('/token?grant_type=password', { email, password }), keep) } catch (e) {
    if (e instanceof HttpError && e.status === 400) throw new Error('The email or password is not correct.')
    throw e
  }
}
export async function logout() {
  const s = session()
  clear()
  if (s) await auth('/logout?scope=local', {}, s.access_token).catch(() => {})
}
let renewing: Promise<Session> | null = null
async function valid(): Promise<Session> {
  const s = session()
  if (!s) throw new HttpError(401, 'session_required', 'Sign in again')
  if (s.expires_at > Date.now() + 60_000) return s
  // A refresh token works once, so parallel calls must share one renewal.
  renewing ??= auth('/token?grant_type=refresh_token', { refresh_token: s.refresh_token }).then((d) => save(d), (e) => {
    if (e instanceof HttpError && e.status >= 400 && e.status < 500 && e.status !== 429) { clear(); throw new HttpError(401, 'session_required', 'Sign in again') }
    throw e
  }).finally(() => { renewing = null })
  return renewing
}

export const recover = (email: string) => auth(`/recover?redirect_to=${encodeURIComponent(location.origin + '/command')}`, { email })
export const setPassword = async (password: string) => auth('/user', { password }, (await valid()).access_token, 'PUT')

/** Opens the session that an invitation or password email carries, and removes it from the address bar. */
export function sessionFromLink(): 'none' | 'set_password' | 'expired' {
  const h = new URLSearchParams(location.hash.slice(1))
  if (!h.has('access_token') && !h.has('error')) return 'none'
  history.replaceState(null, '', location.pathname)
  if (h.has('error')) return 'expired'
  clear()
  save({ access_token: h.get('access_token'), refresh_token: h.get('refresh_token'), expires_in: h.get('expires_in') }, false)
  return 'set_password'
}

export async function verifyCode(factorId: string, code: string) {
  const s = await valid()
  const c = await auth(`/factors/${factorId}/challenge`, {}, s.access_token)
  save(await auth(`/factors/${factorId}/verify`, { challenge_id: c.id, code: code.replace(/\s/g, '') }, s.access_token))
}
export async function enroll(): Promise<{ id: string; qr: string; secret: string }> {
  const s = await valid()
  const user = await request(`${AUTH_URL}/user`, { headers: { apikey: PUBLIC_KEY, authorization: `Bearer ${s.access_token}` } })
  // An enrolment that was started and not finished blocks a new one.
  for (const f of (user.factors || []) as Json[]) if (f.status !== 'verified') await auth(`/factors/${f.id}`, {}, s.access_token, 'DELETE')
  const d = await auth('/factors', { factor_type: 'totp', friendly_name: `Command ${new Date().toISOString().slice(0, 16)}` }, s.access_token)
  return { id: d.id, qr: d.totp.qr_code, secret: d.totp.secret }
}

export const orgId = () => localStorage.getItem(ORG) || ''
export const chooseOrg = (id: string) => (id ? localStorage.setItem(ORG, id) : localStorage.removeItem(ORG))
export async function command<T = Json>(body: Json): Promise<T> {
  const s = await valid(), org = orgId()
  try {
    return await post<T>(`${FUNCTIONS_URL}/rescue-command-api`, { ...(org ? { org_id: org } : {}), ...body }, { authorization: `Bearer ${s.access_token}` }, 45_000)
  } catch (e) {
    if (e instanceof HttpError && e.code === 'wrong_organization') chooseOrg('')
    if (e instanceof HttpError && e.status === 401) clear()
    throw e
  }
}
