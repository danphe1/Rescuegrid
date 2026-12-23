// Staging only: builds the staging database and checks the deployed functions from the outside.
// It runs in the staging project, and answers only to the random token in staging_ops.config.
import { staging } from "./env.ts";
import postgres from "npm:postgres@3.4.7";

// deno-lint-ignore no-explicit-any
type Any = any;
const URL_ = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const MIGRATIONS = ["20260901100000_live_baseline.sql", "20261223000100_tenancy_and_reliability.sql"];
const PNG = "data:image/png;base64," + btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Uint8Array(80)));

async function http(path: string, body: Any, headers: Record<string, string> = {}, method = "POST") {
  const r = await fetch(URL_ + path, { method, headers: { "content-type": "application/json", ...headers }, body: method === "GET" ? undefined : JSON.stringify(body) });
  return { status: r.status, headers: r.headers, data: await r.json().catch(() => ({})) as Any };
}
const fn = (name: string, body: Any, headers = {}) => http(`/functions/v1/${name}`, body, headers);
const field = (token: string, body: Any) => fn("rescue-tracker-api", body, { "x-device-token": token });
const command = (token: string, body: Any) => fn("rescue-command-api", body, { authorization: `Bearer ${token}` });
const service = { apikey: KEY, authorization: `Bearer ${KEY}` };
const random = () => crypto.randomUUID().slice(0, 8);
const phone = () => "98" + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, "0");

async function staff(sql: Any, org: string, role: string, email: string) {
  const password = crypto.randomUUID().replaceAll("-", "").slice(0, 20);
  const u = await http("/auth/v1/admin/users", { email, password, email_confirm: true }, service);
  if (!u.data.id) throw new Error("create user: " + JSON.stringify(u.data));
  await sql`insert into rescue_memberships(user_id, email, org_id, role) values (${u.data.id}, ${email}, ${org}, ${role})`;
  const s = await http("/auth/v1/token?grant_type=password", { email, password }, { apikey: ANON });
  if (!s.data.access_token) throw new Error("sign in: " + JSON.stringify(s.data));
  return { email, password, token: s.data.access_token as string };
}
const person = (code: string, name: string) => ({
  team_code: code, name, phone: phone(), pin: "74" + random(), address: "Made-up address", blood_group: "O+", deployment_district: "Kathmandu", emergency_contact_name: "Made-up contact",
  emergency_contact_phone: phone(), profile_photo_data_url: PNG, tracking_terms_accepted: true, location_permission_confirmed: true,
});

async function migrate(sql: Any, base: string) {
  const done: string[] = [];
  const [{ exists }] = await sql`select to_regclass('public.rescue_devices') is not null as exists`;
  if (exists) throw new Error("the database is not empty");
  for (const f of MIGRATIONS) {
    const r = await fetch(`${base}/supabase/migrations/${f}`);
    if (!r.ok) throw new Error(`${f}: ${r.status}`);
    const text = await r.text();
    await sql.begin(async (tx: Any) => {
      await tx.unsafe(text);
      await tx`create schema if not exists supabase_migrations`;
      await tx`create table if not exists supabase_migrations.schema_migrations(version text primary key, statements text[], name text)`;
      await tx`insert into supabase_migrations.schema_migrations(version, name) values (${f.slice(0, 14)}, ${f.slice(15, -4)})`;
    });
    done.push(f);
  }
  return { done };
}

/** One made-up coordinator to try Command with, and the scheduler secret for the cron job. */
async function seed(sql: Any) {
  const org = "00000000-0000-4000-8000-000000000001";
  const login = await staff(sql, org, "org_admin", "coordinator@staging.example.com");
  const team = await command(login.token, { action: "create_team_auto", name: "Staging Team A" });
  if (team.status !== 200) throw new Error(JSON.stringify(team.data));
  await sql`insert into staging_ops.config(name, value) values ('login_email', ${login.email}), ('login_password', ${login.password}),
    ('team_code', ${team.data.code}), ('scheduler_secret', ${staging.SCHEDULER_SECRET}) on conflict (name) do update set value = excluded.value`;
  return { seeded: true };
}

async function smoke(sql: Any) {
  const results: { check: string; ok: boolean; got?: string }[] = [];
  const is = (check: string, got: unknown, want: unknown) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    results.push(ok ? { check, ok } : { check, ok, got: JSON.stringify(got)?.slice(0, 200) });
  };
  const slug = `smoke-${random()}`;
  const [a] = await sql`insert into rescue_organizations(name, slug) values ('Smoke A', ${slug + "-a"}) returning id`;
  const [b] = await sql`insert into rescue_organizations(name, slug) values ('Smoke B', ${slug + "-b"}) returning id`;
  const chief = await staff(sql, a.id, "org_admin", `${slug}-chief@staging.example.com`), viewer = await staff(sql, a.id, "viewer", `${slug}-viewer@staging.example.com`);
  const other = await staff(sql, b.id, "org_admin", `${slug}-other@staging.example.com`);
  const team = (await command(chief.token, { action: "create_team_auto", name: slug })).data;
  const me = person(team.code, "Smoke Rescuer"), reg = (await fn("rescue-registration-api", me)).data;
  const t = reg.device_token, now = () => new Date().toISOString();

  is("a new rescuer waits for approval", (await field(t, { action: "status" })).data.approval_status, "pending");
  is("no mission before approval", (await field(t, { action: "start" })).status, 403);
  is("another organization cannot approve the rescuer", (await command(other.token, { action: "set_approval", device_id: reg.device_id, status: "approved" })).status, 404);
  is("a viewer cannot approve the rescuer", (await command(viewer.token, { action: "set_approval", device_id: reg.device_id, status: "approved" })).status, 403);
  is("the coordinator approves", (await command(chief.token, { action: "set_approval", device_id: reg.device_id, status: "approved" })).status, 200);
  is("wrong code is refused", (await field("", { action: "login", phone: me.phone, pin: "000000x" })).data.code, "bad_credentials");
  is("mission starts", (await field(t, { action: "start", client_event_id: "s1" })).data.operational_status, "on_mission");
  is("the same start again changes nothing", (await field(t, { action: "start", client_event_id: "s1" })).data.duplicate, true);
  const points = [1, 2, 3].map((i) => ({ recorded_at: now(), latitude: 27.7 + i / 1000, longitude: 85.3, accuracy: 9, client_event_id: `p${i}` }));
  is("three positions are stored", (await field(t, { action: "location", points })).data.stored, 3);
  is("replayed positions are not stored twice", (await field(t, { action: "location", points })).data.duplicates, 3);
  is("SOS is raised", (await field(t, { action: "sos", client_event_id: "x1" })).data.sos_status, "raised");
  const sos = async (token: string) => ((await command(token, { action: "snapshot" })).data.sos_events ?? []).length;
  is("Command sees the SOS", (await sos(chief.token)) > 0, true);
  is("the other organization does not", await sos(other.token), 0);
  is("Command acknowledges", (await command(chief.token, { action: "ack_sos", device_id: reg.device_id })).status, 200);
  is("the phone shows the acknowledgement", (await field(t, { action: "status" })).data.sos_status, "acknowledged");
  is("Command resolves", (await command(chief.token, { action: "resolve_sos", device_id: reg.device_id, note: "smoke test" })).status, 200);
  is("mission ends", (await field(t, { action: "end", client_event_id: "e1" })).data.operational_status, "off_duty");
  is("sign-out works", (await field(t, { action: "logout" })).status, 200);
  is("the old token is dead", (await field(t, { action: "status" })).status, 401);
  is("the public key cannot read rescuers", (await http("/rest/v1/rescue_devices?select=id", null, { apikey: ANON, authorization: `Bearer ${ANON}` }, "GET")).status >= 400, true);
  is("a coordinator cannot read tables directly", (await http("/rest/v1/rescue_devices?select=id", null, { apikey: ANON, authorization: `Bearer ${chief.token}` }, "GET")).status >= 400, true);
  is("the scheduler refuses a wrong secret", (await fn("rescue-scheduler", {}, { "x-scheduler-secret": "x".repeat(40) })).status, 401);
  is("the scheduler runs, with push set up", (await fn("rescue-scheduler", {}, { "x-scheduler-secret": staging.SCHEDULER_SECRET })).data.push?.configured, true);
  const cors = async (origin: string) => (await fn("rescue-tracker-api", { action: "status" }, { origin })).headers.get("access-control-allow-origin");
  is("the staging site may call the server", await cors(staging.ALLOWED_ORIGINS), staging.ALLOWED_ORIGINS);
  is("another site may not", await cors("https://example.org"), null);
  await sql`update rescue_organizations set active = false where slug like ${slug + "%"}`;
  await sql`update rescue_memberships set active = false where email like ${slug + "%"}`;
  return { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) , total: results.length };
}

export function ops(base: string) {
  Deno.serve(async (req) => {
    const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1, onnotice: () => {} });
    try {
      const [row] = await sql`select value from staging_ops.config where name = 'token'`;
      const given = req.headers.get("x-ops-token") || "";
      if (!row || given.length < 32 || given !== row.value) return new Response("not allowed", { status: 401 });
      const { action } = await req.json();
      const result = action === "migrate" ? await migrate(sql, base) : action === "seed" ? await seed(sql) : action === "smoke" ? await smoke(sql) : { error: "unknown action" };
      return Response.json(result);
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    } finally {
      await sql.end();
    }
  });
}
