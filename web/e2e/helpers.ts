import { readFileSync } from 'node:fs'
import { expect, type Browser, type Page } from '@playwright/test'

const env = Object.fromEntries(readFileSync('../.stack/env', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))
export const BASE = env.SUPABASE_URL
if (!/^http:\/\/127\.0\.0\.1:/.test(BASE)) throw new Error('These tests write data. They only run against the local stack.')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any
const ip = () => Array.from(crypto.getRandomValues(new Uint8Array(4))).join('.')
const json = async (r: Response) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${r.status} ${JSON.stringify(d)}`); return d as Any }
export const db = (path: string, init: RequestInit = {}) => fetch(`${BASE}/rest/v1/${path}`, { ...init, headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json', prefer: 'return=representation' } }).then(json)
export const call = (fn: string, body: Any, headers = {}) => fetch(`${BASE}/functions/v1/${fn}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip(), ...headers }, body: JSON.stringify(body) }).then(json)

export async function org() {
  const id = crypto.randomUUID().slice(0, 8)
  return (await db('rescue_organizations', { method: 'POST', body: JSON.stringify({ name: `Org ${id}`, slug: `org-${id}` }) }))[0]
}
export async function staff(orgId: string, role: string) {
  const email = `${role}-${crypto.randomUUID().slice(0, 8)}@example.test`, password = crypto.randomUUID()
  const u = await fetch(`${BASE}/auth/v1/admin/users`, { method: 'POST', headers: { authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`, 'content-type': 'application/json' }, body: JSON.stringify({ email, password, email_confirm: true }) }).then(json)
  await db('rescue_memberships', { method: 'POST', body: JSON.stringify({ user_id: u.id, email, org_id: orgId, role }) })
  const s = await fetch(`${BASE}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }).then(json)
  return { id: u.id as string, email, password, command: (body: Any) => call('rescue-command-api', body, { authorization: `Bearer ${s.access_token}` }) }
}
export type Staff = Awaited<ReturnType<typeof staff>>

export const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64')
export const mobile = () => '98' + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, '0')

export async function rescuer(admin: Staff, name = 'Maya Test', teamId?: string, code?: string) {
  if (!code) { const t = await admin.command({ action: 'create_team_auto', name: `Alpha ${crypto.randomUUID().slice(0, 4)}` }); code = t.code; teamId = t.team.id }
  const phone = mobile(), pin = '74' + phone.slice(-4)
  const d = await call('rescue-registration-api', { team_code: code, name, phone, pin, address: 'Dhunche', blood_group: 'O+', deployment_district: 'Rasuwa', emergency_contact_name: 'Test Contact', emergency_contact_phone: mobile(), profile_photo_data_url: 'data:image/png;base64,' + PHOTO.toString('base64'), tracking_terms_accepted: true, location_permission_confirmed: true })
  await admin.command({ action: 'set_approval', device_id: d.device_id, status: 'approved' })
  return { id: d.device_id as string, token: d.device_token as string, phone, pin, code: code!, teamId: teamId!, api: (body: Any) => call('rescue-tracker-api', body, { 'x-device-token': d.device_token }) }
}
export async function openField(page: Page, r: { phone: string; pin: string }) {
  await page.goto('/rescuer')
  await page.getByLabel('Phone').fill(r.phone)
  await page.getByLabel('Rescuer code').fill(r.pin)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByText('CURRENT ASSIGNMENT')).toBeVisible()
}
export async function openCommand(page: Page, s: Staff) {
  await page.goto('/command')
  await page.getByLabel('Email').fill(s.email)
  await page.getByLabel('Password').fill(s.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText('Total Rescuers')).toBeVisible()
}
export const phone = async (browser: Browser) => (await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['geolocation'], geolocation: { latitude: 28.1, longitude: 85.3, accuracy: 12 } })).newPage()
export async function holdSos(page: Page) {
  const b = page.locator('.sos-hold')
  await b.scrollIntoViewIfNeeded()
  await b.hover()
  await page.mouse.down()
  await page.waitForTimeout(3300)
  await page.mouse.up()
}
export const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
