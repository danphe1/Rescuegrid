// Load check against the local stack: many phones send positions while coordinators watch, and one phone raises an SOS.
// It measures this machine, not Supabase. Use it to find errors and slow queries, not to promise a capacity.
import { admin, call, command, field, org, rows, staff } from "../api/helpers.ts";
import { sha256 } from "../../supabase/functions/_shared/crypto.ts";

const PHONES = Number(Deno.env.get("PHONES") || 300), SECONDS = Number(Deno.env.get("LOAD_SECONDS") || 30), EVERY = 3000;
const o = await org("Load"), chief = await staff(o.id, "org_admin");
const teams = await rows(admin.from("rescue_teams").insert(Array.from({ length: 10 }, (_, i) => ({ name: `Load ${i}`, join_code_hash: crypto.randomUUID(), org_id: o.id, active: true }))).select("id"));
const tokens = Array.from({ length: PHONES }, () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", ""));
await rows(admin.from("rescue_devices").insert(await Promise.all(tokens.map(async (t, i) => ({
  team_id: teams[i % 10].id, rescuer_name: `Load ${i}`, phone: "97" + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e8).padStart(8, "0"), token_hash: await sha256(t), approval_status: "approved",
  address: "x", blood_group: "O+", emergency_contact_name: "x", emergency_contact_phone: "9800000000", deployment_district: "Kaski", profile_photo_data_url: "data:image/png;base64,x",
})))).select("id"));
const times: Record<string, number[]> = {};
let errors = 0;
async function timed(name: string, p: () => Promise<{ status: number; data: unknown }>) {
  const t = performance.now();
  try {
    const r = await p();
    if (r.status !== 200 && errors++ < 5) console.log(name, r.status, JSON.stringify(r.data).slice(0, 200));
  } catch (e) { if (errors++ < 5) console.log(name, String(e).slice(0, 200)); }
  (times[name] ??= []).push(performance.now() - t);
}
for (let i = 0; i < PHONES; i += 20) await Promise.all(tokens.slice(i, i + 20).map((t) => timed("start", () => field(t, { action: "start" }))));
const end = Date.now() + SECONDS * 1000, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
let sent = 0;
const phone = async (t: string, i: number) => {
  await wait(i * EVERY / PHONES);
  while (Date.now() < end) {
    const at = Date.now(), point = { recorded_at: new Date().toISOString(), latitude: 27 + Math.random(), longitude: 85 + Math.random(), accuracy: 8 };
    sent++;
    await timed("gps", () => field(t, { action: "location", points: [point] }));
    await wait(Math.max(0, EVERY - (Date.now() - at)));
  }
};
const watcher = async () => { while (Date.now() < end) { await timed("snapshot", () => command(chief.token, { action: "snapshot" })); await wait(2000); } };
await Promise.all([...tokens.map(phone), ...Array.from({ length: 5 }, watcher), wait(SECONDS * 500).then(() => timed("sos", () => field(tokens[0], { action: "sos" }))), wait(1).then(() => timed("key", () => call("rescue-push-subscribe", { action: "key" })))]);
const stored = await admin.from("rescue_locations").select("id,rescue_devices!inner(team_id)", { count: "exact", head: true }).in("rescue_devices.team_id", teams.map((t: { id: string }) => t.id));
for (const [k, v] of Object.entries(times)) { v.sort((a, b) => a - b); const p = (q: number) => Math.round(v[Math.min(v.length - 1, Math.floor(v.length * q))]); console.log(`${k.padEnd(9)} n=${v.length} p50=${p(0.5)}ms p95=${p(0.95)}ms max=${p(1)}ms`); }
console.log(`phones=${PHONES} seconds=${SECONDS} positions sent=${sent} stored=${stored.count} errors=${errors}`);
if (errors || stored.count !== sent) Deno.exit(1);
