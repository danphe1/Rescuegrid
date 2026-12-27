const base = (v: string | undefined) => (v || '').replace(/\/$/, '')
const supabase = base(import.meta.env.VITE_SUPABASE_URL)

// Each address can point somewhere else, so the backend can move away from Supabase without a code change.
export const FUNCTIONS_URL = base(import.meta.env.VITE_FUNCTIONS_URL) || `${supabase}/functions/v1`
export const AUTH_URL = base(import.meta.env.VITE_AUTH_URL) || `${supabase}/auth/v1`
export const PUBLIC_KEY: string = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || ''
export const configured = Boolean(FUNCTIONS_URL.startsWith('http') && PUBLIC_KEY)

// Answers are checked where they are used. A stricter type would only move the casts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>

export class HttpError extends Error {
  /** status 0 means that no answer arrived, so the server may or may not have stored the request. */
  constructor(public status: number, public code: string, message: string, public data: Json = {}) {
    super(message)
  }
}

export async function request<T = Json>(url: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  let r: Response, text: string
  try {
    r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
    text = await r.text()
  } catch {
    throw new HttpError(0, 'network', 'No connection to the server')
  }
  let data: Json
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    // A captive portal answers 200 with a web page. That is not a delivery.
    throw new HttpError(r.ok ? 0 : r.status, 'bad_answer', 'The server gave an unexpected answer')
  }
  if (!r.ok) throw new HttpError(r.status, data.code || data.error_code || 'error', data.error || data.msg || data.error_description || `Request failed (${r.status})`, data)
  return data as T
}

export const post = <T = Json>(url: string, body: Json, headers: Record<string, string> = {}, timeoutMs?: number) =>
  request<T>(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }, timeoutMs)

export const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')
