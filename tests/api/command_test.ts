import { admin, assert, assertEquals, BASE, call, command, field, ok, org, PNG, rescuer, rows, staff, type Any } from "./helpers.ts";
const A = await org("Alpha"), B = await org("Bravo");
const a = await staff(A.id, "org_admin"), b = await staff(B.id, "org_admin");
const Z = await rescuer(a.token, { name: "Alpha One" }), Y = await rescuer(b.token, { name: "Bravo One" });
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, sanitizeOps: false, sanitizeResources: false });
const uid = "11111111-1111-4111-8111-111111111111";

test("another organization cannot read or change anything", async () => {
  await ok(field(Z.token, { action: "start" }));
  await ok(field(Z.token, { action: "sos", latitude: 27.7, longitude: 85.3 }));
  await ok(field(Z.token, { action: "mission_photo", photo_data_url: PNG }));
  await ok(field(Z.token, { action: "case_report", report_type: "found", description: "secret-alpha" }));
  await ok(command(a.token, { action: "send_message", device_id: Z.id, message: "alpha only" }));
  const inc = (await ok(command(a.token, { action: "create_incident", name: "Alpha flood" }))).incident;
  await ok(command(a.token, { action: "upsert_assignment", device_id: Z.id, incident_ref: inc.id, area: "North" }));
  const asset = (await ok(command(a.token, { action: "upsert_asset", asset_type: "ambulance", name: "A1" }))).asset_id;
  const one = async (t: string, k = "device_id", v = Z.id) => (await rows(admin.from(t).select("id").eq(k, v).limit(1)))[0].id;
  const sos = await one("rescue_sos_events"), photo = await one("rescue_mission_photos"), msg = await one("rescue_messages"), asg = await one("rescue_assignments"), rep = await one("rescue_case_reports");
  const member = await one("rescue_memberships", "org_id", A.id);
  const d = Z.id;
  const attempts: Any[] = [
    { action: "profile", device_id: d }, { action: "activity", device_id: d }, { action: "gps_track", device_id: d }, { action: "photo", photo_id: photo },
    { action: "set_approval", device_id: d, status: "revoked" }, { action: "delete_profile", device_id: d }, { action: "move_team", device_id: d, team_id: Y.teamId }, { action: "move_team", device_id: Y.id, team_id: Z.teamId },
    { action: "set_leader", team_id: Z.teamId, device_id: Y.id }, { action: "rename_team", team_id: Z.teamId, name: "stolen" }, { action: "archive_team", team_id: Z.teamId }, { action: "rotate_team_code", team_id: Z.teamId },
    { action: "send_message", device_id: d, message: "x" }, { action: "broadcast_message", team_id: Z.teamId, message: "x" }, { action: "cancel_message", message_id: msg },
    { action: "ack_sos", device_id: d }, { action: "ack_sos", sos_event_id: sos }, { action: "resolve_sos", sos_event_id: sos, note: "closed by other" }, { action: "set_operational_status", device_id: d, status: "off_duty" },
    { action: "upsert_assignment", device_id: d, incident_id: "x" }, { action: "upsert_assignment", device_id: Y.id, incident_ref: inc.id }, { action: "upsert_assignment", device_id: Y.id, incident_id: "x", asset_id: asset }, { action: "close_assignment", assignment_id: asg },
    { action: "update_incident", incident_id: inc.id, name: "stolen" }, { action: "share_incident", incident_id: inc.id, org_slug: B.slug }, { action: "update_case_report", id: rep, status: "closed" }, { action: "upsert_asset", asset_id: asset, asset_type: "x", name: "stolen" },
    { action: "export", kind: "gps", device_id: d }, { action: "export", kind: "gps", team_id: Z.teamId }, { action: "set_member", member_id: member, active: false },
  ];
  for (const body of attempts) assertEquals((await command(b.token, body)).status, 404, JSON.stringify(body));
  for (const body of [{ action: "snapshot" }, { action: "photos" }, { action: "case_reports" }, { action: "audit_log" }, { action: "members" }, ...["rescuers", "missions", "gps", "sos", "case_reports", "mission_reports"].map((kind) => ({ action: "export", kind }))]) {
    const text = JSON.stringify(await ok(command(b.token, body)));
    for (const leak of [Z.id, Z.phone, "secret-alpha", "alpha only", inc.id, "Alpha One"]) assert(!text.includes(leak), `${JSON.stringify(body)} leaks ${leak}`);
  }
  assertEquals((await command(b.token, { action: "snapshot", org_id: A.id })).status, 403);
});

test("the database refuses direct access with the public key and with a coordinator session", async () => {
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const tables = ["rescue_devices", "rescue_teams", "rescue_locations", "rescue_messages", "rescue_sos_events", "rescue_mission_photos", "rescue_memberships", "rescue_organizations", "rescue_audit_log", "rescue_push_endpoints", "rescue_case_reports", "rescue_push_subscriptions"];
  for (const t of tables) for (const token of [anon, a.token]) {
    const r = await fetch(`${BASE}/rest/v1/${t}?select=*`, { headers: { authorization: `Bearer ${token}` } });
    const text = await r.text(); assert([401, 403].includes(r.status), `${t}: ${r.status} ${text}`);
  }
  for (const fn of ["rescue_apply_event", "rescue_sos_transition", "rescue_ingest_locations", "rescue_rate_hit"]) {
    const r = await fetch(`${BASE}/rest/v1/rpc/${fn}`, { method: "POST", headers: { authorization: `Bearer ${a.token}`, "content-type": "application/json" }, body: "{}" });
    assert(r.status >= 400, fn); await r.body?.cancel();
  }
});

test("each role can do its own work and nothing above it", async () => {
  const roles = Object.fromEntries(await Promise.all(["viewer", "dispatcher", "incident_commander", "org_admin", "platform_admin"].map(async (r) => [r, await staff(A.id, r)])));
  const matrix: [Any, string][] = [
    [{ action: "whoami" }, "viewer"], [{ action: "snapshot" }, "viewer"], [{ action: "profile", device_id: Z.id }, "dispatcher"], [{ action: "send_message", device_id: Z.id, message: "x" }, "dispatcher"],
    [{ action: "export", kind: "rescuers" }, "incident_commander"], [{ action: "create_incident", name: "Role test" }, "incident_commander"], [{ action: "audit_log" }, "org_admin"], [{ action: "members" }, "org_admin"],
    [{ action: "create_team_auto", name: "Role team" }, "org_admin"], [{ action: "create_organization", name: "New org", slug: "new-" + crypto.randomUUID().slice(0, 8) }, "platform_admin"],
  ];
  const order = ["viewer", "dispatcher", "incident_commander", "org_admin", "platform_admin"];
  for (const [body, min] of matrix) for (const role of order) {
    assertEquals((await command(roles[role].token, body)).status, order.indexOf(role) >= order.indexOf(min) ? 200 : 403, `${role} ${body.action}`);
  }
  assertEquals((await ok(command(roles.viewer.token, { action: "snapshot" }))).teams[0].join_code_display, null, "viewer sees no join codes");
});

test("no session, a device token, a plain user and a disabled member are all refused", async () => {
  assertEquals((await call("rescue-command-api", { action: "snapshot" })).status, 401);
  assertEquals((await command("garbage", { action: "snapshot" })).status, 401);
  assertEquals((await command(Deno.env.get("SUPABASE_ANON_KEY")!, { action: "snapshot" })).status, 401);
  assertEquals((await command((await staff(null, "none")).token, { action: "snapshot" })).status, 403);
  const m = await staff(A.id, "dispatcher", { role: "coordinator" });
  const id = (await rows(admin.from("rescue_memberships").select("id").eq("user_id", m.id).single())).id;
  await ok(command(a.token, { action: "set_member", member_id: id, active: false }));
  assertEquals((await command(m.token, { action: "snapshot" })).status, 403, "the old coordinator flag must not bring access back");
});

test("an existing coordinator account keeps working in the original organization", async () => {
  const old = await staff(null, "old", { role: "coordinator" });
  const w = await ok(command(old.token, { action: "whoami" }));
  assertEquals([w.role, w.organization.name], ["org_admin", "Nepal Scouts"]);
});

test("sharing an incident shows position only, and stops when it is withdrawn", async () => {
  const inc = (await ok(command(a.token, { action: "create_incident", name: "Joint operation" }))).incident;
  const u = await rescuer(a.token, { name: "Shared Unit" });
  await ok(command(a.token, { action: "upsert_assignment", device_id: u.id, incident_ref: inc.id }));
  await ok(field(u.token, { action: "start" }));
  await ok(field(u.token, { action: "location", points: [{ recorded_at: new Date().toISOString(), latitude: 28.1, longitude: 84.1, accuracy: 5 }] }));
  await ok(command(a.token, { action: "share_incident", incident_id: inc.id, org_slug: B.slug }));
  let s = await ok(command(b.token, { action: "snapshot" }));
  assertEquals(s.incidents.find((i: Any) => i.id === inc.id).access, "view");
  assertEquals(s.partner_units.map((p: Any) => [p.rescuer_name, p.last_lat]), [["Shared Unit", 28.1]]);
  assert(!JSON.stringify(s).includes(u.phone), "phone must not be shared");
  assertEquals((await command(b.token, { action: "upsert_assignment", device_id: Y.id, incident_ref: inc.id })).status, 404, "view cannot assign");
  await ok(command(a.token, { action: "share_incident", incident_id: inc.id, org_slug: B.slug, level: "operate" }));
  await ok(command(b.token, { action: "upsert_assignment", device_id: Y.id, incident_ref: inc.id }));
  await ok(command(a.token, { action: "share_incident", incident_id: inc.id, org_slug: B.slug, level: "none" }));
  s = await ok(command(b.token, { action: "snapshot" }));
  assertEquals([s.incidents.some((i: Any) => i.id === inc.id), s.partner_units.length], [false, 0]);
});

test("assignment reaches the rescuer, moves with the mission and closes with it", async () => {
  const r = await rescuer(a.token);
  const inc = (await ok(command(a.token, { action: "create_incident", name: "Landslide", severity: "high", district: "Kaski" }))).incident;
  await ok(command(a.token, { action: "upsert_assignment", device_id: r.id, incident_ref: inc.id, area: "Sector 2", task: "Search" }));
  let s = await ok(field(r.token, { action: "status" }));
  assertEquals([s.operational_status, s.assignment.incident_name, s.assignment.area, s.assignment.status], ["alerted", "Landslide", "Sector 2", "assigned"]);
  await ok(field(r.token, { action: "en_route" })); await ok(field(r.token, { action: "start" }));
  assertEquals((await ok(field(r.token, { action: "status" }))).assignment.status, "active");
  assertEquals((await command(a.token, { action: "update_incident", incident_id: inc.id, status: "closed" })).status, 409);
  await ok(field(r.token, { action: "end" }));
  s = await ok(field(r.token, { action: "status" }));
  assertEquals([s.assignment, s.operational_status], [null, "off_duty"]);
  await ok(command(a.token, { action: "update_incident", incident_id: inc.id, status: "closed" }));
});

test("teams: codes, rename, move, leader and archive", async () => {
  const r = await rescuer(a.token);
  const t2 = (await ok(command(a.token, { action: "create_team", name: "Second", code: "CODE-" + r.phone }))).team;
  assertEquals((await command(a.token, { action: "create_team", name: "Third", code: "CODE-" + r.phone })).status, 409);
  await ok(command(a.token, { action: "set_leader", team_id: r.teamId, device_id: r.id, make: true }));
  await ok(command(a.token, { action: "move_team", device_id: r.id, team_id: t2.id }));
  const s = await ok(command(a.token, { action: "snapshot" }));
  assertEquals(s.teams.find((t: Any) => t.id === r.teamId).leader_device_id, null, "a member who leaves is no longer leader");
  const { code } = await ok(command(a.token, { action: "rotate_team_code", team_id: r.teamId }));
  assertEquals((await call("rescue-registration-api", { ...r.reg, phone: "9811111111", team_code: r.code })).status, 403, "old code");
  assert(code.length === 10);
  await ok(field(r.token, { action: "start" }));
  assertEquals((await command(a.token, { action: "archive_team", team_id: t2.id })).status, 409);
  await ok(field(r.token, { action: "end" }));
  await ok(command(a.token, { action: "archive_team", team_id: t2.id }));
});

test("broadcast reaches approved members only and reports the count", async () => {
  const r = await rescuer(a.token), m = await rescuer(a.token, { code: r.code, teamId: r.teamId }); await rescuer(a.token, { code: r.code, teamId: r.teamId, approve: false });
  assertEquals((await ok(command(a.token, { action: "broadcast_message", team_id: r.teamId, message: "Weather alert", priority: "urgent" }))).sent, 2);
  assertEquals((await ok(field(m.token, { action: "status" }))).messages[0].message, "Weather alert");
});

test("Command status changes follow the mission rules", async () => {
  const r = await rescuer(a.token);
  assertEquals((await command(a.token, { action: "set_operational_status", device_id: r.id, status: "returning" })).status, 409);
  await ok(command(a.token, { action: "set_operational_status", device_id: r.id, status: "on_mission" }));
  assert((await ok(field(r.token, { action: "status" }))).active_mission_id, "a mission exists, so GPS is accepted");
  await ok(command(a.token, { action: "set_operational_status", device_id: r.id, status: "available" }));
  assertEquals((await ok(field(r.token, { action: "status" }))).active_mission_id, null);
});

test("exports neutralize spreadsheet formulas and are logged", async () => {
  const r = await rescuer(a.token, { name: "=HYPERLINK(\"http://x\",\"y\")" });
  const e = await ok(command(a.token, { action: "export", kind: "rescuers" }));
  assert(e.csv.includes("'=HYPERLINK"), "formula is quoted"); assertEquals(e.truncated, false); assert(e.csv.includes(r.phone));
  const log = await ok(command(a.token, { action: "audit_log" }));
  assert(log.entries.some((x: Any) => x.action === "export" && x.actor_id === a.id));
});

test("the audit log cannot be changed, even by the service role", async () => {
  for (const p of [admin.from("rescue_audit_log").delete().gt("id", 0), admin.from("rescue_audit_log").update({ action: "x" }).gt("id", 0)]) assert((await p).error, "must fail");
});

test("a revoke with an open SOS is refused", async () => {
  const r = await rescuer(a.token);
  await ok(field(r.token, { action: "sos" }));
  for (const body of [{ action: "set_approval", status: "revoked" }, { action: "delete_profile" }]) assertEquals((await command(a.token, { ...body, device_id: r.id })).data.code, "sos_open");
});

test("an admin cannot raise anyone to platform admin or change their own access", async () => {
  assertEquals((await command(a.token, { action: "invite_member", email: "x@example.test", role: "platform_admin" })).status, 403);
  const own = (await ok(command(a.token, { action: "members" }))).members.find((m: Any) => m.user_id === a.id);
  assertEquals((await command(a.token, { action: "set_member", member_id: own.id, role: "viewer" })).status, 409);
});

test("an existing account can be added to a second organization", async () => {
  const p = await staff(A.id, "viewer");
  await ok(command(b.token, { action: "invite_member", email: p.email, role: "dispatcher" }));
  assertEquals((await ok(command(p.token, { action: "whoami" }))).organizations.length, 2);
  assertEquals((await ok(command(p.token, { action: "whoami", org_id: B.id }))).role, "dispatcher");
});

test("the live Command page's own broadcast format still works", async () => {
  const r = await rescuer(a.token);
  assertEquals((await command(a.token, { action: "broadcast_message", kind: "alert", scope: "team", team_id: "", message: "x" })).status, 400, "no team must never mean everyone");
  assertEquals((await ok(command(a.token, { action: "broadcast_message", kind: "alert", scope: "team", team_id: r.teamId, message: "Confirm SAFE" }))).recipients, 1);
  const m = (await ok(field(r.token, { action: "status" }))).messages[0];
  assertEquals([m.message, m.priority], ["[ALERT] Confirm SAFE", "emergency"]);
});

test("missions that nobody ended can be closed together, but never one with an open SOS", async () => {
  const [r, s] = [await rescuer(a.token), await rescuer(a.token)];
  for (const x of [r, s]) await ok(field(x.token, { action: "start" }));
  await ok(field(s.token, { action: "sos" }));
  await rows(admin.from("rescue_devices").update({ last_seen_at: new Date(Date.now() - 30 * 3_600_000).toISOString() }).in("id", [r.id, s.id]));
  assertEquals((await ok(command(a.token, { action: "end_inactive_missions" }))).count, 1);
  assert((await rows(admin.from("rescue_devices").select("active_mission_id").eq("id", r.id).single())).active_mission_id, "counting changes nothing");
  await ok(command(a.token, { action: "end_inactive_missions", confirm: true }));
  const after = await rows(admin.from("rescue_devices").select("id,active_mission_id").in("id", [r.id, s.id]));
  assertEquals(after.map((d: Any) => Boolean(d.active_mission_id) === (d.id === s.id)), [true, true]);
});
