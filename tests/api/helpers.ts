import { createClient } from "npm:@supabase/supabase-js@2.102.0";
export { assert, assertEquals } from "./assert.ts";

export const BASE = Deno.env.get("SUPABASE_URL")!;
if (!/^http:\/\/127\.0\.0\.1:/.test(BASE)) throw new Error("These tests write data. They only run against the local stack.");
export const admin = createClient(BASE, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
// deno-lint-ignore no-explicit-any
export type Any = any;

const ip = () => Array.from(crypto.getRandomValues(new Uint8Array(4))).join(".");
export async function call(fn: string, body: Any, headers: Record<string, string> = {}) {
  const r = await fetch(`${BASE}/functions/v1/${fn}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const text = await r.text();
  let data: Any = {};
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: r.status, data, headers: r.headers };
}
export const field = (token: string, body: Any) => call("rescue-tracker-api", body, { "x-device-token": token });
export const command = (token: string, body: Any) => call("rescue-command-api", body, { authorization: `Bearer ${token}` });

export const PNG = "data:image/png;base64," + btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Uint8Array(80)));
export const mobile = () => "98" + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, "0");

export async function ok(p: Promise<{ status: number; data: Any }>) {
  const r = await p;
  if (r.status !== 200) throw new Error(`expected 200, got ${r.status}: ${JSON.stringify(r.data)}`);
  return r.data;
}
export async function rows(p: PromiseLike<{ data: Any; error: Any }>) {
  const { data, error } = await p;
  if (error) throw new Error(error.message);
  return data;
}
export async function org(name: string) {
  const slug = name.toLowerCase().replace(/\W+/g, "-") + "-" + crypto.randomUUID().slice(0, 8);
  return await rows(admin.from("rescue_organizations").insert({ name, slug }).select("*").single());
}
export async function staff(orgId: string | null, role: string, meta: Any = {}) {
  const email = `${role}-${crypto.randomUUID().slice(0, 8)}@example.test`, password = crypto.randomUUID();
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: meta });
  if (error) throw error;
  if (orgId) await rows(admin.from("rescue_memberships").insert({ user_id: data.user.id, email, org_id: orgId, role }));
  return { ...(await signIn(email, password)), id: data.user.id, email, password };
}
export async function signIn(email: string, password: string) {
  const r = await fetch(`${BASE}/auth/v1/token?grant_type=password`, { method: "POST", headers: { "content-type": "application/json", apikey: "x" }, body: JSON.stringify({ email, password }) });
  const d = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(d));
  return { token: d.access_token as string, refresh: d.refresh_token as string };
}
export async function rescuer(adminToken: string, opts: { approve?: boolean; code?: string; teamId?: string; name?: string } = {}) {
  let { code, teamId } = opts;
  if (!code) {
    const t = await ok(command(adminToken, { action: "create_team_auto", name: "Team " + crypto.randomUUID().slice(0, 6) }));
    code = t.code; teamId = t.team.id;
  }
  const phone = mobile(), pin = "74" + phone.slice(-4);
  const reg = {
    team_code: code, name: opts.name || "Test Rescuer", phone, pin, address: "Kathmandu", blood_group: "O+", deployment_district: "Kathmandu", emergency_contact_name: "Test Contact",
    emergency_contact_phone: mobile(), profile_photo_data_url: PNG, tracking_terms_accepted: true, location_permission_confirmed: true,
  };
  const d = await ok(call("rescue-registration-api", reg));
  if (opts.approve !== false) await ok(command(adminToken, { action: "set_approval", device_id: d.device_id, status: "approved" }));
  return { id: d.device_id as string, token: d.device_token as string, phone, pin, code, teamId, reg };
}
export const device = (id: string) => rows(admin.from("rescue_devices").select("*").eq("id", id).single());
export const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1000).toISOString();
