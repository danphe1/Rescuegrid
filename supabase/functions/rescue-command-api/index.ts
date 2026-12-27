import { ApiError, type Ctx, serve } from "../_shared/http.ts";
import { all, audit, db, noToken, q, type Row } from "../_shared/db.ts";
import { sha256 } from "../_shared/crypto.ts";
import { need, type Role, ROLES, type Staff, staffFrom } from "../_shared/staff.ts";
import { csv, safety, SOS_ESCALATE_SECONDS, tracking } from "../_shared/state.ts";
import { drainPush, enqueuePush } from "../_shared/push.ts";
import { districts } from "../_shared/districts.ts";
import { oneOf, optNum, optStr, optUuid, position, required, str, uuid, when } from "../_shared/validate.ts";

const OPEN_ASSIGNMENT = ["assigned", "accepted", "active"];
const PRIORITIES = ["normal", "urgent", "emergency"] as const;
const DEVICE = "id,team_id,rescuer_name,phone,active,approval_status,mission_status,operational_status,safe_due_at,last_safe_at,sos,sos_status,sos_raised_at,sos_acknowledged_at," +
  "last_seen_at,last_internet_at,last_gps_at,last_lat,last_long,last_accuracy,battery,last_note,deployment_district,active_mission_id,mission_started_at,joined_at,revoked_at";
const TEAM = "id,name,join_code_display,join_code_expires_at,checkin_minutes,leader_device_id,active,archived_at,created_at";
const chunk = <T>(a: T[], n = 100) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

type Handler = (s: Staff, b: Row, ctx: Ctx) => Promise<Row>;

// --- Scope ---------------------------------------------------------------------
// Every read and write starts from one of these, so a record of another
// organization answers "not found", the same as one that does not exist.
const teamsOf = (s: Staff) => all<Row>((a, z) => db.from("rescue_teams").select(TEAM).eq("org_id", s.org.id).order("created_at").order("id").range(a, z));

async function teamIn(s: Staff, id: unknown, field = "team_id"): Promise<Row> {
  const t = await q<Row | null>(db.from("rescue_teams").select(TEAM).eq("id", uuid(id, field)).eq("org_id", s.org.id).maybeSingle());
  if (!t) throw new ApiError(404, "not_found", "Team not found");
  return t;
}
async function deviceIn(s: Staff, id: unknown): Promise<Row> {
  const d = await q<Row | null>(db.from("rescue_devices").select("*,team:rescue_teams!rescue_devices_team_id_fkey!inner(id,name,org_id,leader_device_id)")
    .eq("id", uuid(id, "device_id")).eq("team.org_id", s.org.id).maybeSingle());
  if (!d) throw new ApiError(404, "not_found", "Rescuer not found");
  return d;
}
async function sharedIncidents(s: Staff): Promise<Map<string, string>> {
  const rows = await q<Row[]>(db.from("rescue_incident_access").select("incident_id,level,expires_at").eq("org_id", s.org.id));
  return new Map(rows.filter((r) => !r.expires_at || new Date(r.expires_at) > new Date()).map((r) => [r.incident_id, r.level]));
}
async function incidentIn(s: Staff, id: unknown, own = false): Promise<Row> {
  const i = await q<Row | null>(db.from("rescue_incidents").select("*").eq("id", uuid(id, "incident_id")).maybeSingle());
  if (i && (i.org_id === s.org.id || (!own && (await sharedIncidents(s)).get(i.id) === "operate"))) return i;
  throw new ApiError(404, "not_found", "Incident not found");
}
async function sosIn(s: Staff, b: Row): Promise<Row> {
  if (b.sos_event_id) {
    const e = await q<Row | null>(db.from("rescue_sos_events").select("*").eq("id", uuid(b.sos_event_id, "sos_event_id")).maybeSingle());
    if (!e) throw new ApiError(404, "not_found", "SOS not found");
    await deviceIn(s, e.device_id);
    return e;
  }
  const d = await deviceIn(s, b.device_id);
  const open = await q<Row[]>(db.from("rescue_sos_events").select("*").eq("device_id", d.id).neq("status", "resolved").order("raised_at", { ascending: false }).limit(1));
  if (!open.length) throw new ApiError(404, "not_found", "This rescuer has no open SOS");
  return open[0];
}

const log = (s: Staff, ctx: Ctx, action: string, target_type?: string, target_id?: string | null, details: Row = {}) =>
  audit({ org_id: s.org.id, actor_type: "user", actor_id: s.id, action, target_type, target_id, correlation_id: ctx.correlationId, details });
const activity = (device_id: string, event_type: string, message: string, metadata: Row = {}) =>
  q(db.from("rescue_activity_events").insert({ device_id, event_type, message: message.slice(0, 3000), metadata }));
/** Push is a hint. A push failure must not undo the operation it reports. */
async function notify(rows: Parameters<typeof enqueuePush>[0]) {
  try {
    await enqueuePush(rows);
    // @ts-ignore EdgeRuntime exists on Supabase only.
    const later = globalThis.EdgeRuntime?.waitUntil?.bind(globalThis.EdgeRuntime);
    const run = drainPush().catch((e) => console.error(JSON.stringify({ level: "error", message: "push: " + (e as Error).message })));
    if (later) later(run);
  } catch (e) {
    console.error(JSON.stringify({ level: "error", message: "push queue: " + (e as Error).message }));
  }
}

async function devicesOf(s: Staff, teams: Row[]): Promise<Row[]> {
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const rows = (await Promise.all(chunk(teams.map((t) => t.id)).map((ids) =>
    all<Row>((a, z) => db.from("rescue_devices").select(DEVICE).in("team_id", ids).order("joined_at").order("id").range(a, z))))).flat();
  return rows.map((d) => ({ ...d, team_name: names.get(d.team_id) ?? null, safety_status: safety(d, s.org.safe_grace_minutes), ...tracking(d) }));
}

async function forDevices<T = Row>(ids: string[], build: (ids: string[], a: number, z: number) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>) {
  return (await Promise.all(chunk(ids).map((c) => all<T>((a, z) => build(c, a, z))))).flat();
}

async function snapshot(s: Staff): Promise<Row> {
  const teams = await teamsOf(s), devices = await devicesOf(s, teams), ids = devices.map((d) => d.id);
  const shared = await sharedIncidents(s);
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  const [assignments, assets, sos, checkins, own, foreign, cases, messages] = await Promise.all([
    forDevices(ids, (c, a, z) => db.from("rescue_assignments").select("*,asset:rescue_assets(id,asset_type,name,identifier)").in("device_id", c).in("status", OPEN_ASSIGNMENT).order("assigned_at", { ascending: false }).order("id").range(a, z)),
    all<Row>((a, z) => db.from("rescue_assets").select("*").eq("org_id", s.org.id).order("name").order("id").range(a, z)),
    forDevices(ids, (c, a, z) => db.from("rescue_sos_events").select("*").in("device_id", c).neq("status", "resolved").order("raised_at", { ascending: false }).order("id").range(a, z)),
    forDevices(ids, (c, a, z) => db.from("rescue_checkins").select("id,device_id,checkin_type,note,latitude,longitude,captured_at,received_at").in("device_id", c).gte("received_at", dayAgo).order("captured_at", { ascending: false }).order("id").range(a, z)),
    all<Row>((a, z) => db.from("rescue_incidents").select("*").eq("org_id", s.org.id).order("opened_at", { ascending: false }).order("id").range(a, z)),
    shared.size ? q<Row[]>(db.from("rescue_incidents").select("*,owner:rescue_organizations!rescue_incidents_org_id_fkey(name)").in("id", [...shared.keys()])) : [],
    all<Row>((a, z) => db.from("rescue_case_reports").select("*").eq("org_id", s.org.id).not("status", "in", "(resolved,closed)").order("received_at", { ascending: false }).order("id").range(a, z)),
    forDevices(ids, (c, a, z) => db.from("rescue_messages").select("id,device_id,message,priority,created_at,delivered_at,read_at,acknowledged_at,sender_type").in("device_id", c).gte("created_at", dayAgo).order("created_at", { ascending: false }).order("id").range(a, z)),
  ]);
  // Units that another organization placed on an incident shared with us: name and position only, no phone or profile.
  const foreignIds = foreign.map((i) => i.id);
  const partners = foreignIds.length
    ? (await q<Row[]>(db.from("rescue_assignments").select("incident_ref,area,task,device:rescue_devices(id,rescuer_name,sos,active_mission_id,operational_status,last_gps_at,last_lat,last_long,last_accuracy,last_internet_at,last_seen_at)").in("incident_ref", foreignIds).in("status", OPEN_ASSIGNMENT)))
      .filter((r) => r.device && !ids.includes(r.device.id)).map((r) => ({ incident_id: r.incident_ref, area: r.area, task: r.task, ...r.device, ...tracking(r.device) }))
    : [];
  const names = new Map(devices.map((d) => [d.id, d.rescuer_name]));
  const now = Date.now();
  return {
    ok: true, server_time: new Date(now).toISOString(), organization: { id: s.org.id, name: s.org.name, safe_interval_minutes: s.org.safe_interval_minutes, safe_grace_minutes: s.org.safe_grace_minutes, auto_approve: s.org.auto_approve }, role: s.role, districts,
    teams: teams.map((t) => ({ ...t, leader_name: names.get(t.leader_device_id) ?? null, join_code_display: s.role === "viewer" ? null : t.join_code_display })),
    devices, assignments, assets, checkins, case_reports: cases, messages, partner_units: partners,
    sos_events: sos.sort((a, b) => String(b.raised_at).localeCompare(String(a.raised_at))).map((e) => ({ ...e, escalated: e.status === "raised" && now - new Date(e.created_at).getTime() > SOS_ESCALATE_SECONDS * 1000 })),
    incidents: [...own.map((i) => ({ ...i, access: "own" })), ...foreign.map(({ owner, ...i }) => ({ ...i, access: shared.get(i.id), owner_name: owner?.name }))],
  };
}

async function createTeam(s: Staff, b: Row, ctx: Ctx, name: string, code: string) {
  const minutes = Math.max(5, Math.min(240, Math.round(optNum(b.checkin_minutes) || 15)));
  const { data, error } = await db.from("rescue_teams").insert({
    name, join_code_hash: await sha256(code), join_code_display: code, checkin_minutes: minutes, active: true, org_id: s.org.id, join_code_expires_at: when(b.expires_at),
  }).select(TEAM).single();
  if (error?.code === "23505") throw new ApiError(409, "code_in_use", "Team code already exists");
  if (error) throw new Error(error.message);
  await log(s, ctx, "team_created", "team", data.id, { name });
  return { ok: true, team: data, code };
}
/** Leaves out characters that people confuse when they read a code aloud. */
function newCode() {
  const abc = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  return [...crypto.getRandomValues(new Uint8Array(10))].map((n) => abc[n % abc.length]).join("");
}

async function sendMessages(s: Staff, b: Row, ctx: Ctx, targets: Row[], action: string) {
  // The current Command page sends a kind instead of a priority.
  const kind = b.kind ? oneOf(b.kind, ["message", "reminder", "alert"] as const, "kind") : null;
  const prefix = ({ alert: "[ALERT] ", reminder: "[REMINDER] " } as Row)[kind ?? ""] ?? "";
  const text = (prefix + required(b.message, "message", 3000)).slice(0, 3000);
  const priority = kind ? ({ alert: "emergency", reminder: "urgent", message: "normal" } as Row)[kind] : b.priority ? oneOf(b.priority, PRIORITIES, "priority") : "normal";
  if (!targets.length) throw new ApiError(400, "no_recipients", "No approved rescuer would receive this message");
  const sent = (await Promise.all(chunk(targets, 500).map((c) => q<Row[]>(db.from("rescue_messages").insert(c.map((d) => ({
    device_id: d.id, team_id: d.team_id, sender_user_id: s.id, sender_type: "coordinator", message: text, priority,
  }))).select("id,device_id"))))).flat();
  await notify(sent.map((m) => ({ device_id: m.device_id, message_id: m.id, kind: priority === "normal" ? "message" : "urgent", dedupe_key: `msg:${m.id}` })));
  await log(s, ctx, action, "message", sent.length === 1 ? sent[0].id : null, { recipients: sent.length, priority });
  return { ok: true, sent: sent.length, recipients: sent.length };
}

const MISSION_FOR: Row = { available: "ended", alerted: "ended", off_duty: "ended" };

const EXPORTS: Row = {
  rescuers: ["rescuer_name", "team_name", "phone", "approval_status", "operational_status", "safety_status", "tracking_health", "deployment_district", "last_lat", "last_long", "last_gps_at", "last_seen_at", "joined_at"],
  missions: ["id", "rescuer_name", "team_name", "status", "started_at", "ended_at"],
  gps: ["rescuer_name", "mission_id", "recorded_at", "received_at", "latitude", "longitude", "accuracy", "battery", "event_type", "uploaded_from_offline"],
  sos: ["id", "rescuer_name", "team_name", "status", "verified", "raised_at", "acknowledged_at", "resolved_at", "latitude", "longitude", "accuracy", "resolution_note"],
  case_reports: ["id", "report_type", "status", "person_name", "person_age", "people_count", "description", "contact_phone", "place", "latitude", "longitude", "captured_at", "received_at", "rescuer_name"],
  mission_reports: ["rescuer_name", "team_name", "mission_id", "report_text", "latitude", "longitude", "reported_at"],
};

async function exportCsv(s: Staff, b: Row, ctx: Ctx) {
  const kind = oneOf(b.kind, Object.keys(EXPORTS), "kind");
  const from = when(b.from) || new Date(Date.now() - 30 * 86_400_000).toISOString(), to = when(b.to) || new Date().toISOString();
  const teams = await teamsOf(s);
  let devices = await devicesOf(s, teams);
  if (b.device_id) { const d = await deviceIn(s, b.device_id); devices = devices.filter((x) => x.id === d.id); }
  if (b.team_id) { const t = await teamIn(s, b.team_id); devices = devices.filter((x) => x.team_id === t.id); }
  const by = new Map(devices.map((d) => [d.id, d])), ids = [...by.keys()];
  const named = (r: Row) => ({ ...r, rescuer_name: by.get(r.device_id)?.rescuer_name ?? null, team_name: by.get(r.device_id)?.team_name ?? null });
  const MAX = 50_000;
  const ranged = (table: string, cols: string, time: string) => forDevices(ids, (c, a, z) => db.from(table).select(cols).in("device_id", c).gte(time, from).lte(time, to).order(time).order("id").range(a, z));
  let rows: Row[];
  if (kind === "rescuers") rows = devices;
  else if (kind === "missions") rows = (await ranged("rescue_missions", "*", "started_at")).map(named);
  else if (kind === "gps") rows = (await ranged("rescue_locations", "*", "recorded_at")).map(named);
  else if (kind === "sos") rows = (await ranged("rescue_sos_events", "*", "raised_at")).map(named);
  else if (kind === "mission_reports") rows = (await ranged("rescue_mission_reports", "*", "reported_at")).map(named);
  else rows = (await all<Row>((a, z) => db.from("rescue_case_reports").select("*").eq("org_id", s.org.id).gte("received_at", from).lte("received_at", to).order("received_at").order("id").range(a, z))).map(named);
  // The reader must know when a file is not the whole answer.
  const truncated = kind === "gps" && rows.length >= 20_000 || rows.length > MAX;
  rows = rows.slice(0, MAX);
  await log(s, ctx, "export", "csv", kind, { rows: rows.length, from, to, truncated });
  return { ok: true, filename: `rescuegrid-${kind}-${to.slice(0, 10)}.csv`, rows: rows.length, truncated, csv: csv(rows, EXPORTS[kind]) };
}

/** The lowest role that may run each action. An action that is not listed here cannot run. */
const ACTIONS: Record<string, [Role, Handler]> = {
  whoami: ["viewer", async (s) => ({ ok: true, user: { id: s.id, email: s.email }, role: s.role, mfa: s.mfa, organization: { id: s.org.id, name: s.org.name }, organizations: s.orgs.map((o) => ({ id: o.id, name: o.name })) })],
  snapshot: ["viewer", snapshot],

  photos: ["viewer", async (s) => {
    const ids = (await devicesOf(s, await teamsOf(s))).filter((d) => d.active).map((d) => d.id);
    const rows = (await Promise.all(chunk(ids, 50).map((c) => q<Row[]>(db.from("rescue_devices").select("id,profile_photo_data_url").in("id", c).not("profile_photo_data_url", "is", null))))).flat();
    return { ok: true, photos: rows.map((r) => ({ id: r.id, photo: r.profile_photo_data_url })) };
  }],
  profile: ["dispatcher", async (s, b, ctx) => {
    const { team, token_hash: _t, rescuer_pin_hash: _p, pin_hash: _q, ...d } = await deviceIn(s, b.device_id);
    const [missions, photos, reports] = await Promise.all([
      q<Row[]>(db.from("rescue_missions").select("id,started_at,ended_at,status").eq("device_id", d.id).order("started_at", { ascending: false }).limit(50)),
      q<Row[]>(db.from("rescue_mission_photos").select("id,mission_id,caption,latitude,longitude,captured_at").eq("device_id", d.id).order("captured_at", { ascending: false }).limit(50)),
      q<Row[]>(db.from("rescue_mission_reports").select("id,mission_id,report_text,reported_at").eq("device_id", d.id).order("reported_at", { ascending: false }).limit(50)),
    ]);
    await log(s, ctx, "profile_viewed", "device", d.id);
    return { ok: true, device: { ...d, team_name: team.name, is_leader: team.leader_device_id === d.id, safety_status: safety(d, s.org.safe_grace_minutes), ...tracking(d) }, missions, photos, reports };
  }],
  photo: ["dispatcher", async (s, b) => {
    const p = await q<Row | null>(db.from("rescue_mission_photos").select("*").eq("id", uuid(b.photo_id, "photo_id")).maybeSingle());
    if (!p) throw new ApiError(404, "not_found", "Photo not found");
    await deviceIn(s, p.device_id);
    return { ok: true, photo: p };
  }],
  activity: ["viewer", async (s, b) => {
    const d = await deviceIn(s, b.device_id);
    const rows = await q<Row[]>(db.from("rescue_activity_events").select("id,event_type,message,latitude,longitude,created_at,mission_id").eq("device_id", d.id).order("created_at", { ascending: false }).limit(200));
    return { ok: true, activity: rows.map((r) => ({ ...r, type: r.event_type, label: r.event_type })) };
  }],
  gps_track: ["viewer", async (s, b) => {
    const d = await deviceIn(s, b.device_id), mission = optUuid(b.mission_id, "mission_id");
    const LIMIT = 5000, since = when(b.since);
    // Newest first, then reversed: when a track is too long, the oldest part is left out, not the current position.
    const rows: Row[] = [];
    while (rows.length < LIMIT) {
      let query = db.from("rescue_locations").select("mission_id,recorded_at,received_at,latitude,longitude,accuracy,battery,event_type,note,uploaded_from_offline").eq("device_id", d.id);
      if (mission) query = query.eq("mission_id", mission);
      if (since) query = query.gte("recorded_at", since);
      const page = await q<Row[]>(query.order("recorded_at", { ascending: false }).order("id", { ascending: false }).range(rows.length, rows.length + 999));
      rows.push(...page);
      if (page.length < 1000) break;
    }
    return { ok: true, points: rows.reverse(), truncated: rows.length >= LIMIT };
  }],

  set_approval: ["org_admin", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id), status = oneOf(b.status, ["approved", "hold", "revoked"] as const, "status"), now = new Date().toISOString();
    if (status === "revoked") {
      if (d.sos) throw new ApiError(409, "sos_open", "Resolve the open SOS before you revoke this rescuer");
      if (d.active_mission_id) await q(db.rpc("rescue_apply_event", { p_device: d.id, p_event: "end", p_client_event_id: null, p_captured_at: now, p_note: "Mission ended because access was revoked" }));
      await q(db.from("rescue_push_endpoints").delete().eq("device_id", d.id));
    }
    const patch: Row = { approval_status: status, active: status !== "revoked" };
    if (status === "approved") Object.assign(patch, { approved_at: now, approved_by: s.id, revoked_at: null, revoked_by: null, ...(d.mission_status === "pending" ? { operational_status: "available" } : {}) });
    if (status === "revoked") Object.assign(patch, { revoked_at: now, revoked_by: s.id, token_hash: await noToken() });
    await q(db.from("rescue_devices").update(patch).eq("id", d.id));
    if (status === "approved") await q(db.from("rescue_sos_events").update({ verified: true }).eq("device_id", d.id).neq("status", "resolved"));
    await activity(d.id, "approval_" + status, "Access set to " + status);
    await log(s, ctx, "approval_" + status, "device", d.id, { from: d.approval_status, reason: str(b.reason, 500) || undefined });
    return { ok: true };
  }],
  delete_profile: ["org_admin", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id);
    if (d.sos) throw new ApiError(409, "sos_open", "Resolve the open SOS first");
    await ACTIONS.set_approval[1](s, { device_id: d.id, status: "revoked", reason: "profile removed" }, ctx);
    await q(db.from("rescue_teams").update({ leader_device_id: null }).eq("leader_device_id", d.id));
    return { ok: true, inactive: true };
  }],

  create_team: ["org_admin", async (s, b, ctx) => {
    const code = str(b.code, 100);
    if (code.length < 6) throw new ApiError(400, "invalid_field", "Use a team code of at least 6 characters");
    return await createTeam(s, b, ctx, required(b.name, "team name", 120, 2), code);
  }],
  create_team_auto: ["org_admin", (s, b, ctx) => createTeam(s, b, ctx, required(b.name, "team name", 120, 2), newCode())],
  rotate_team_code: ["org_admin", async (s, b, ctx) => {
    const t = await teamIn(s, b.team_id), code = newCode();
    await q(db.from("rescue_teams").update({ join_code_hash: await sha256(code), join_code_display: code, join_code_expires_at: when(b.expires_at) }).eq("id", t.id));
    await log(s, ctx, "team_code_rotated", "team", t.id);
    return { ok: true, code };
  }],
  rename_team: ["org_admin", async (s, b, ctx) => {
    const t = await teamIn(s, b.team_id), name = required(b.name, "team name", 120, 2);
    await q(db.from("rescue_teams").update({ name }).eq("id", t.id));
    await log(s, ctx, "team_renamed", "team", t.id, { from: t.name, to: name });
    return { ok: true };
  }],
  archive_team: ["org_admin", async (s, b, ctx) => {
    const t = await teamIn(s, b.team_id), archive = b.archive !== false;
    if (archive) {
      const busy = await q<Row[]>(db.from("rescue_devices").select("id").eq("team_id", t.id).or("active_mission_id.not.is.null,sos.eq.true").limit(1));
      if (busy.length) throw new ApiError(409, "team_busy", "A member is on a mission or has an open SOS");
    }
    await q(db.from("rescue_teams").update({ archived_at: archive ? new Date().toISOString() : null, active: !archive }).eq("id", t.id));
    await log(s, ctx, archive ? "team_archived" : "team_restored", "team", t.id);
    return { ok: true };
  }],
  move_team: ["org_admin", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id), t = await teamIn(s, b.team_id);
    if (t.archived_at) throw new ApiError(409, "team_archived", "This team is archived");
    await q(db.from("rescue_teams").update({ leader_device_id: null }).eq("leader_device_id", d.id).neq("id", t.id));
    await q(db.from("rescue_devices").update({ team_id: t.id }).eq("id", d.id));
    await activity(d.id, "team_changed", "Moved to team " + t.name);
    await log(s, ctx, "team_moved", "device", d.id, { from: d.team_id, to: t.id });
    return { ok: true };
  }],
  set_leader: ["org_admin", async (s, b, ctx) => {
    const t = await teamIn(s, b.team_id), make = b.make !== false;
    let id: string | null = null;
    if (make) {
      const d = await deviceIn(s, b.device_id);
      if (d.team_id !== t.id || d.approval_status !== "approved") throw new ApiError(409, "not_member", "The leader must be an approved member of this team");
      id = d.id;
    }
    await q(db.from("rescue_teams").update({ leader_device_id: id }).eq("id", t.id));
    await log(s, ctx, "leader_set", "team", t.id, { device_id: id });
    return { ok: true };
  }],

  disable_team_code: ["org_admin", async (s, b, ctx) => {
    const t = await teamIn(s, b.team_id);
    await q(db.from("rescue_teams").update({ join_code_hash: null, join_code_display: null }).eq("id", t.id));
    await log(s, ctx, "team_code_disabled", "team", t.id);
    return { ok: true };
  }],
  end_inactive_missions: ["incident_commander", async (s, b, ctx) => {
    // Missions that nobody ended keep people on the map as if they were still out.
    const hours = Math.max(24, Math.round(optNum(b.hours) || 24)), before = Date.now() - hours * 3_600_000;
    const old = (await devicesOf(s, await teamsOf(s))).filter((d) => d.active_mission_id && !d.sos && new Date(d.last_seen_at || d.mission_started_at || 0).getTime() < before);
    if (b.confirm !== true) return { ok: true, count: old.length, names: old.map((d) => d.rescuer_name) };
    for (const part of chunk(old, 20)) {
      await Promise.all(part.map((d) => q(db.rpc("rescue_apply_event", { p_device: d.id, p_event: "end", p_client_event_id: null, p_captured_at: new Date().toISOString(), p_note: `Ended by Command after ${hours} hours without contact` }))));
    }
    await log(s, ctx, "inactive_missions_ended", "device", null, { count: old.length, hours });
    return { ok: true, count: old.length };
  }],

  send_message: ["dispatcher", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id);
    return await sendMessages(s, b, ctx, [d], "message_sent");
  }],
  broadcast_message: ["dispatcher", async (s, b, ctx) => {
    // Without this check, a missing team would turn a team message into a message to everyone.
    if (b.scope === "team" && !b.team_id) throw new ApiError(400, "invalid_field", "Choose a team");
    const team = b.team_id && b.scope !== "all" ? await teamIn(s, b.team_id) : null;
    const targets = (await devicesOf(s, team ? [team] : await teamsOf(s))).filter((d) => d.active && d.approval_status === "approved");
    return await sendMessages(s, b, ctx, targets, "broadcast_sent");
  }],
  cancel_message: ["dispatcher", async (s, b, ctx) => {
    const m = await q<Row | null>(db.from("rescue_messages").select("id,device_id,read_at").eq("id", uuid(b.message_id, "message_id")).maybeSingle());
    if (!m) throw new ApiError(404, "not_found", "Message not found");
    await deviceIn(s, m.device_id);
    await q(db.from("rescue_messages").update({ cancelled_at: new Date().toISOString() }).eq("id", m.id));
    await log(s, ctx, "message_cancelled", "message", m.id, { already_read: Boolean(m.read_at) });
    return { ok: true, already_read: Boolean(m.read_at) };
  }],

  ack_sos: ["dispatcher", async (s, b, ctx) => {
    const e = await sosIn(s, b);
    const r = await q<Row>(db.rpc("rescue_sos_transition", { p_sos: e.id, p_actor: s.id, p_to: "acknowledged" }));
    if (r.changed) {
      await log(s, ctx, "sos_acknowledged", "sos", e.id);
      await notify([{ device_id: e.device_id, kind: "sos_ack", dedupe_key: `sos_ack:${e.id}` }]);
    }
    return { ok: true, sos_event_id: e.id, ...r };
  }],
  resolve_sos: ["incident_commander", async (s, b, ctx) => {
    const note = required(b.note, "resolution note", 2000, 3), e = await sosIn(s, b);
    const r = await q<Row>(db.rpc("rescue_sos_transition", { p_sos: e.id, p_actor: s.id, p_to: "resolved", p_note: note }));
    if (r.changed) await log(s, ctx, "sos_resolved", "sos", e.id);
    return { ok: true, sos_event_id: e.id, ...r };
  }],
  set_operational_status: ["dispatcher", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id);
    const status = oneOf(b.status, ["available", "alerted", "en_route", "on_mission", "returning", "off_duty"] as const, "status");
    if (d.approval_status !== "approved") throw new ApiError(409, "not_approved", "Approve this rescuer first");
    const event = ({ en_route: "en_route", on_mission: "start", returning: "returning" } as Row)[status];
    const run = async (p_event: string) => await q<Row>(db.rpc("rescue_apply_event", { p_device: d.id, p_event, p_client_event_id: null, p_captured_at: new Date().toISOString(), p_note: `Status set to ${status} by Command` }));
    if (event) {
      const r = await run(event);
      if (["stale", "no_active_mission"].includes(r.outcome)) throw new ApiError(409, "invalid_transition", `A rescuer who is ${d.operational_status.replace("_", " ")} cannot be set to ${status.replace("_", " ")}`);
    } else {
      if (d.active_mission_id) await run("end");
      await q(db.from("rescue_devices").update({ operational_status: status, ...(d.sos ? {} : { mission_status: MISSION_FOR[status] }) }).eq("id", d.id));
    }
    await log(s, ctx, "status_set", "device", d.id, { from: d.operational_status, to: status });
    return { ok: true };
  }],

  upsert_assignment: ["dispatcher", async (s, b, ctx) => {
    const d = await deviceIn(s, b.device_id);
    if (d.approval_status !== "approved" || !d.active) throw new ApiError(409, "not_approved", "Only an approved rescuer can be assigned");
    let ref: Row | null = null;
    if (b.incident_ref) {
      ref = await incidentIn(s, b.incident_ref);
      if (ref.status === "closed") throw new ApiError(409, "incident_closed", "This incident is closed");
    }
    const asset = optUuid(b.asset_id, "asset_id");
    if (asset && !(await q<Row | null>(db.from("rescue_assets").select("id").eq("id", asset).eq("org_id", s.org.id).maybeSingle()))) throw new ApiError(404, "not_found", "Vehicle or asset not found");
    const row = {
      device_id: d.id, team_id: d.team_id, incident_ref: ref?.id ?? null, incident_id: ref?.id ?? required(b.incident_id, "incident", 120), incident_name: ref?.name ?? optStr(b.incident_name, 200),
      area: optStr(b.area), task: optStr(b.task), meeting_point: optStr(b.meeting_point), safe_route: optStr(b.safe_route), asset_id: asset, assigned_by: s.id, updated_at: new Date().toISOString(),
    };
    const open = await q<Row[]>(db.from("rescue_assignments").select("id,incident_id,status").eq("device_id", d.id).in("status", OPEN_ASSIGNMENT).order("assigned_at", { ascending: false }));
    const same = open.find((o) => o.incident_id === row.incident_id);
    const saved = same
      ? await q<Row>(db.from("rescue_assignments").update(row).eq("id", same.id).select("id").single())
      : await q<Row>(db.from("rescue_assignments").insert({ ...row, status: d.active_mission_id ? "active" : "assigned" }).select("id").single());
    const others = open.filter((o) => o.id !== saved.id).map((o) => o.id);
    if (others.length) await q(db.from("rescue_assignments").update({ status: "cancelled", updated_at: row.updated_at }).in("id", others));
    if (!same && ["available", "off_duty"].includes(d.operational_status)) await q(db.from("rescue_devices").update({ operational_status: "alerted" }).eq("id", d.id));
    await activity(d.id, "assignment", `Assigned to ${row.incident_name || row.incident_id}`, { assignment_id: saved.id });
    await notify([{ device_id: d.id, kind: "urgent", dedupe_key: `assign:${saved.id}:${row.updated_at}` }]);
    await log(s, ctx, same ? "assignment_updated" : "assignment_created", "assignment", saved.id, { device_id: d.id, incident_ref: ref?.id });
    return { ok: true, assignment_id: saved.id };
  }],
  close_assignment: ["dispatcher", async (s, b, ctx) => {
    const a = await q<Row | null>(db.from("rescue_assignments").select("id,device_id").eq("id", uuid(b.assignment_id, "assignment_id")).maybeSingle());
    if (!a) throw new ApiError(404, "not_found", "Assignment not found");
    const d = await deviceIn(s, a.device_id), status = b.status ? oneOf(b.status, ["completed", "cancelled"] as const, "status") : "completed", now = new Date().toISOString();
    await q(db.from("rescue_assignments").update({ status, completed_at: now, updated_at: now }).eq("id", a.id));
    if (d.operational_status === "alerted") await q(db.from("rescue_devices").update({ operational_status: "available" }).eq("id", d.id));
    await log(s, ctx, "assignment_" + status, "assignment", a.id);
    return { ok: true };
  }],

  create_incident: ["incident_commander", async (s, b, ctx) => {
    const p = position(b), district = optStr(b.district, 60);
    if (district && !districts.includes(district)) throw new ApiError(400, "invalid_field", "Choose a valid Nepal district");
    const i = await q<Row>(db.from("rescue_incidents").insert({
      org_id: s.org.id, name: required(b.name, "incident name", 200, 2), severity: b.severity ? oneOf(b.severity, ["low", "moderate", "high", "critical"] as const, "severity") : "moderate",
      district, latitude: p.lat, longitude: p.long, description: optStr(b.description, 3000), opened_by: s.id,
    }).select("*").single());
    await log(s, ctx, "incident_created", "incident", i.id);
    return { ok: true, incident: { ...i, access: "own" } };
  }],
  update_incident: ["incident_commander", async (s, b, ctx) => {
    const i = await incidentIn(s, b.incident_id, true), patch: Row = { updated_at: new Date().toISOString() };
    if (b.name !== undefined) patch.name = required(b.name, "incident name", 200, 2);
    if (b.severity) patch.severity = oneOf(b.severity, ["low", "moderate", "high", "critical"] as const, "severity");
    if (b.description !== undefined) patch.description = optStr(b.description, 3000);
    if (b.status) {
      patch.status = oneOf(b.status, ["open", "contained", "closed"] as const, "status");
      patch.closed_at = patch.status === "closed" ? patch.updated_at : null;
      if (patch.status === "closed" && (await q<Row[]>(db.from("rescue_assignments").select("id").eq("incident_ref", i.id).in("status", OPEN_ASSIGNMENT).limit(1))).length) {
        throw new ApiError(409, "units_assigned", "Close the open assignments of this incident first");
      }
    }
    await q(db.from("rescue_incidents").update(patch).eq("id", i.id));
    await log(s, ctx, "incident_updated", "incident", i.id, { fields: Object.keys(patch), status: patch.status });
    return { ok: true };
  }],
  share_incident: ["org_admin", async (s, b, ctx) => {
    const i = await incidentIn(s, b.incident_id, true);
    const target = await q<Row | null>(db.from("rescue_organizations").select("id,name").eq("slug", required(b.org_slug, "organization code", 80)).eq("active", true).maybeSingle());
    if (!target || target.id === s.org.id) throw new ApiError(404, "not_found", "Organization not found");
    if (b.level === "none") await q(db.from("rescue_incident_access").delete().eq("incident_id", i.id).eq("org_id", target.id));
    else {
      await q(db.from("rescue_incident_access").upsert({
        incident_id: i.id, org_id: target.id, level: oneOf(b.level ?? "view", ["view", "operate"] as const, "level"), granted_by: s.id, granted_at: new Date().toISOString(),
        expires_at: when(b.expires_at) || new Date(Date.now() + 7 * 86_400_000).toISOString(),
      }));
    }
    await log(s, ctx, b.level === "none" ? "incident_unshared" : "incident_shared", "incident", i.id, { org_id: target.id, level: b.level ?? "view" });
    return { ok: true, organization: target.name };
  }],

  case_reports: ["viewer", async (s, b) => {
    let query = db.from("rescue_case_reports").select("*,reporter:rescue_devices!rescue_case_reports_device_id_fkey(rescuer_name)").eq("org_id", s.org.id);
    if (b.report_type) query = query.eq("report_type", oneOf(b.report_type, ["rescue", "missing", "found", "relief"] as const, "report type"));
    return { ok: true, reports: await q<Row[]>(query.order("received_at", { ascending: false }).limit(500)) };
  }],
  create_case_report: ["dispatcher", async (s, b, ctx) => {
    const p = position(b), age = optNum(b.person_age);
    const r = await q<Row>(db.from("rescue_case_reports").insert({
      org_id: s.org.id, incident_ref: b.incident_ref ? (await incidentIn(s, b.incident_ref, true)).id : null, report_type: oneOf(b.report_type, ["rescue", "missing", "found", "relief"] as const, "report type"),
      person_name: optStr(b.person_name, 200), person_age: age === null ? null : Math.max(0, Math.min(130, Math.round(age))), description: required(b.description, "description", 3000),
      contact_phone: optStr(b.contact_phone, 40), place: optStr(b.place, 300), latitude: p.lat, longitude: p.long, updated_by: s.id,
    }).select("id").single());
    await log(s, ctx, "case_created", "case_report", r.id);
    return { ok: true, id: r.id };
  }],
  update_case_report: ["dispatcher", async (s, b, ctx) => {
    const id = uuid(b.id, "id"), patch: Row = { updated_at: new Date().toISOString(), updated_by: s.id };
    if (b.status) patch.status = oneOf(b.status, ["new", "reviewing", "assigned", "resolved", "closed"] as const, "status");
    if (b.incident_ref !== undefined) patch.incident_ref = b.incident_ref ? (await incidentIn(s, b.incident_ref, true)).id : null;
    if (b.assigned_device_id !== undefined) patch.assigned_device_id = b.assigned_device_id ? (await deviceIn(s, b.assigned_device_id)).id : null;
    const rows = await q<Row[]>(db.from("rescue_case_reports").update(patch).eq("id", id).eq("org_id", s.org.id).select("id"));
    if (!rows.length) throw new ApiError(404, "not_found", "Report not found");
    await log(s, ctx, "case_updated", "case_report", id, { status: patch.status });
    return { ok: true };
  }],

  upsert_asset: ["dispatcher", async (s, b, ctx) => {
    const p = position(b), now = new Date().toISOString();
    const row: Row = { org_id: s.org.id, asset_type: required(b.asset_type, "type", 40), name: required(b.name, "name", 120), identifier: optStr(b.identifier, 80), team_id: b.team_id ? (await teamIn(s, b.team_id)).id : null, active: b.active !== false, updated_at: now };
    if (p.lat !== null) Object.assign(row, { last_lat: p.lat, last_long: p.long, last_accuracy: p.accuracy, last_seen_at: now });
    const id = optUuid(b.asset_id, "asset_id");
    const rows = id ? await q<Row[]>(db.from("rescue_assets").update(row).eq("id", id).eq("org_id", s.org.id).select("id")) : await q<Row[]>(db.from("rescue_assets").insert(row).select("id"));
    if (!rows.length) throw new ApiError(404, "not_found", "Vehicle or asset not found");
    await log(s, ctx, id ? "asset_updated" : "asset_created", "asset", rows[0].id);
    return { ok: true, asset_id: rows[0].id };
  }],

  export: ["incident_commander", exportCsv],
  audit_log: ["org_admin", async (s, b) => {
    let query = db.from("rescue_audit_log").select("*").eq("org_id", s.org.id);
    if (optNum(b.before_id)) query = query.lt("id", optNum(b.before_id));
    return { ok: true, entries: await q<Row[]>(query.order("id", { ascending: false }).limit(200)) };
  }],
  update_organization: ["org_admin", async (s, b, ctx) => {
    const interval = Math.round(optNum(b.safe_interval_minutes) ?? s.org.safe_interval_minutes), grace = Math.round(optNum(b.safe_grace_minutes) ?? s.org.safe_grace_minutes);
    if (interval < 15 || interval > 2880 || grace < 0 || grace > 720) throw new ApiError(400, "invalid_field", "The SAFE interval must be 15 to 2880 minutes and the grace time 0 to 720 minutes");
    await q(db.from("rescue_organizations").update({ safe_interval_minutes: interval, safe_grace_minutes: grace, auto_approve: b.auto_approve === undefined ? s.org.auto_approve : b.auto_approve === true }).eq("id", s.org.id));
    await log(s, ctx, "organization_updated", "organization", s.org.id, { interval, grace, auto_approve: b.auto_approve });
    return { ok: true };
  }],
  create_organization: ["platform_admin", async (s, b, ctx) => {
    const slug = str(b.slug, 60).toLowerCase();
    if (!/^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/.test(slug)) throw new ApiError(400, "invalid_field", "Use 3 to 60 lowercase letters, numbers and dashes for the organization code");
    const { data, error } = await db.from("rescue_organizations").insert({ name: required(b.name, "organization name", 160, 2), slug }).select("*").single();
    if (error?.code === "23505") throw new ApiError(409, "code_in_use", "This organization code is taken");
    if (error) throw new Error(error.message);
    await log(s, ctx, "organization_created", "organization", data.id);
    return { ok: true, organization: data };
  }],
  members: ["org_admin", async (s) => ({ ok: true, members: await q<Row[]>(db.from("rescue_memberships").select("id,user_id,email,role,active,created_at").eq("org_id", s.org.id).order("created_at")) })],
  invite_member: ["org_admin", async (s, b, ctx) => {
    const email = str(b.email, 200).toLowerCase(), role = oneOf(b.role, ROLES, "role");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, "invalid_field", "Enter a valid email address");
    if (role === "platform_admin" && !s.platform) throw new ApiError(403, "forbidden", "Only a platform admin can grant this role");
    const redirect = Deno.env.get("INVITE_REDIRECT_URL") || undefined;
    const { data, error } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: redirect });
    let userId = data?.user?.id;
    if (error) {
      // The person already has an account, perhaps from another organization.
      for (let page = 1; !userId; page++) {
        const list = await db.auth.admin.listUsers({ page, perPage: 1000 });
        if (list.error) throw new Error(list.error.message);
        userId = list.data.users.find((u) => u.email?.toLowerCase() === email)?.id;
        if (list.data.users.length < 1000) break;
      }
      if (!userId) throw new ApiError(502, "invite_failed", "The invitation email could not be sent. Check the email settings.");
    }
    await q(db.from("rescue_memberships").upsert({ user_id: userId, email, org_id: s.org.id, role, active: true, created_by: s.id }, { onConflict: "user_id,org_id" }));
    await log(s, ctx, "member_invited", "user", userId, { role });
    return { ok: true, emailed: !error };
  }],
  set_member: ["org_admin", async (s, b, ctx) => {
    const m = await q<Row | null>(db.from("rescue_memberships").select("*").eq("id", uuid(b.member_id, "member_id")).eq("org_id", s.org.id).maybeSingle());
    if (!m) throw new ApiError(404, "not_found", "Member not found");
    if (m.user_id === s.id) throw new ApiError(409, "own_access", "Ask another admin to change your own access");
    const role = b.role ? oneOf(b.role, ROLES, "role") : m.role;
    if ((role === "platform_admin" || m.role === "platform_admin") && !s.platform) throw new ApiError(403, "forbidden", "Only a platform admin can change this");
    await q(db.from("rescue_memberships").update({ role, active: b.active === undefined ? m.active : b.active === true }).eq("id", m.id));
    await log(s, ctx, "member_changed", "user", m.user_id, { role, active: b.active });
    return { ok: true };
  }],
};

// Names that the current live Command page uses.
ACTIONS.regenerate_team_code = ACTIONS.rotate_team_code;
ACTIONS.delete_team = ACTIONS.archive_team;

Deno.serve(serve(200_000, async (ctx) => {
  const staff = await staffFrom(ctx);
  const name = str(ctx.body.action, 40);
  const entry = Object.hasOwn(ACTIONS, name) ? ACTIONS[name] : undefined;
  if (!entry) throw new ApiError(400, "unknown_action", "Unknown action");
  try {
    need(staff, entry[0]);
  } catch (e) {
    await audit({ org_id: staff.org.id, actor_type: "user", actor_id: staff.id, action: name, outcome: "denied", correlation_id: ctx.correlationId });
    throw e;
  }
  return await entry[1](staff, ctx.body as Row, ctx);
}));
