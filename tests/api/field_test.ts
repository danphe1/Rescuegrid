import { admin, assert, assertEquals, at, call, command, device, field, ok, org, PNG, rescuer, rows, staff, type Any } from "./helpers.ts";
const O = await org("Field Org");
const boss = await staff(O.id, "org_admin");
const T = { sanitizeOps: false, sanitizeResources: false };
const test = (name: string, fn: () => Promise<void>) => Deno.test({ name, fn, ...T });
const point = (s: number, extra: Any = {}) => ({ recorded_at: at(s), latitude: 27.7 + s / 1e5, longitude: 85.3, accuracy: 8, battery: 70, ...extra });

test("registration validates every field and waits for approval", async () => {
  const r = await rescuer(boss.token, { approve: false });
  for (const [bad, code] of [[{ phone: "123" }, "invalid_field"], [{ pin: "1111" }, "weak_code"], [{ pin: "111111" }, "weak_code"], [{ deployment_district: "Atlantis" }, "invalid_field"], [{ tracking_terms_accepted: false }, "consent_required"], [{ profile_photo_data_url: "data:image/png;base64,AAAA" }, "invalid_photo"], [{ emergency_contact_name: "<b>x</b>" }, "invalid_field"]] as [Any, string][]) {
    const x = await call("rescue-registration-api", { ...r.reg, ...bad });
    assertEquals([x.status, x.data.code], [400, code], JSON.stringify(bad).slice(0, 60));
  }
  assertEquals((await call("rescue-registration-api", { ...r.reg, team_code: "WRONGCODE" })).status, 403);
  const s = await ok(field(r.token, { action: "status" }));
  assertEquals([s.approval_status, s.team.id], ["pending", r.teamId]);
  const blocked = await field(r.token, { action: "start" });
  assertEquals([blocked.status, blocked.data.code], [403, "pending_approval"]);
});

test("registering twice with the same phone never replaces the account", async () => {
  const r = await rescuer(boss.token);
  const other = await call("rescue-registration-api", { ...r.reg, pin: "998877" });
  assertEquals([other.status, other.data.already_registered], [409, true]);
  await ok(field(r.token, { action: "status" }));
  const spaced = await ok(call("rescue-registration-api", { ...r.reg, phone: "+977 " + r.phone.slice(0, 4) + "-" + r.phone.slice(4) }));
  assertEquals([spaced.device_id, spaced.already_registered], [r.id, true]);
});

test("login upgrades old code hashes, rotates the token and logout revokes it", async () => {
  const r = await rescuer(boss.token);
  const old = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("4821")))).map((b) => b.toString(16).padStart(2, "0")).join("");
  await rows(admin.from("rescue_devices").update({ rescuer_pin_hash: old }).eq("id", r.id));
  const d = await ok(call("rescue-tracker-api", { action: "login", phone: r.phone, pin: "4821" }));
  assert((await device(r.id)).rescuer_pin_hash.startsWith("pbkdf2$"), "hash was upgraded");
  assertEquals((await field(r.token, { action: "status" })).status, 401, "old token");
  await ok(call("rescue-tracker-api", { action: "login", phone: r.phone, pin: "4821" }));
  const again = await ok(call("rescue-tracker-api", { action: "login", phone: r.phone, pin: "4821" }));
  await ok(field(again.device_token, { action: "logout" }));
  assertEquals((await field(again.device_token, { action: "status" })).status, 401, "after logout");
  assert(d.device_token !== again.device_token);
});

test("guessing a rescuer code is stopped after 8 tries", async () => {
  const r = await rescuer(boss.token);
  const results: number[] = [];
  for (let i = 0; i < 9; i++) results.push((await call("rescue-tracker-api", { action: "login", phone: r.phone, pin: "00000" + i })).status);
  assertEquals(results, [403, 403, 403, 403, 403, 403, 403, 403, 429]);
  const same = await call("rescue-tracker-api", { action: "login", phone: "9800000001", pin: "1234567" });
  assertEquals(same.data.error, "Phone number or rescuer code is incorrect");
});

test("an unknown action is refused, never answered with ok", async () => {
  const r = await rescuer(boss.token);
  for (const action of ["bogus", "", "__proto__"]) {
    const x = await field(r.token, { action });
    assertEquals([x.status, x.data.code], [400, "unknown_action"], action);
  }
});

test("a 3000-point offline backlog is stored completely, and a replay adds nothing", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start", captured_at: at(50_000), client_event_id: "s1" }));
  const points = Array.from({ length: 3000 }, (_, i) => point(45_000 - i * 15, { client_event_id: "p" + i, offline: true }));
  const first = await ok(field(r.token, { action: "update", event: "location", points }));
  assertEquals([first.received, first.stored, first.duplicates, first.invalid, first.outside_mission], [3000, 3000, 0, 0, 0]);
  const second = await ok(field(r.token, { action: "update", event: "location", points }));
  assertEquals([second.stored, second.duplicates], [0, 3000]);
  const { count } = await admin.from("rescue_locations").select("id", { count: "exact", head: true }).eq("device_id", r.id);
  assertEquals(count, 3000);
});

test("a late old point never replaces a newer position", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start", captured_at: at(4000) }));
  await ok(field(r.token, { action: "location", points: [point(5, { latitude: 27.9 })] }));
  await ok(field(r.token, { action: "location", points: [point(10, { latitude: 27.1 }), point(3600, { latitude: 26.5 })] }));
  const d = await device(r.id);
  assertEquals(d.last_lat, 27.9);
  const snap = await ok(command(boss.token, { action: "snapshot" }));
  const row = snap.devices.find((x: Any) => x.id === r.id);
  assertEquals([row.last_lat, row.tracking_health], [27.9, "LIVE"], "Command sees it");
});

test("a stale position is marked LOST and an invalid point is counted, not stored", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start", captured_at: at(4000) }));
  const g = await ok(field(r.token, { action: "location", points: [point(3000), { recorded_at: at(1), latitude: 999, longitude: 1 }, { recorded_at: at(1), latitude: 0, longitude: 0 }] }));
  assertEquals([g.stored, g.invalid], [1, 2]);
  const snap = await ok(command(boss.token, { action: "snapshot" }));
  assertEquals(snap.devices.find((x: Any) => x.id === r.id).tracking_health, "LOST");
});

test("points captured outside a mission are not stored", async () => {
  const r = await rescuer(boss.token);
  const g = await ok(field(r.token, { action: "location", points: [point(5)] }));
  assertEquals([g.stored, g.outside_mission], [0, 1]);
  assertEquals((await device(r.id)).last_lat, null);
});

test("offline points of an ended mission join that mission", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start", captured_at: at(5000), client_event_id: "a" }));
  const m1 = (await device(r.id)).active_mission_id;
  await ok(field(r.token, { action: "end", captured_at: at(3000), client_event_id: "b" }));
  await ok(field(r.token, { action: "start", captured_at: at(1000), client_event_id: "c" }));
  const m2 = (await device(r.id)).active_mission_id;
  await ok(field(r.token, { action: "location", points: [point(4000, { client_event_id: "x" }), point(500, { client_event_id: "y" })] }));
  const l = await rows(admin.from("rescue_locations").select("client_event_id,mission_id").eq("device_id", r.id).order("client_event_id"));
  assertEquals(l.map((x: Any) => x.mission_id), [m1, m2]);
});

test("mission steps run in order, and repeating one changes nothing", async () => {
  const r = await rescuer(boss.token);
  const states: string[] = [];
  for (const e of ["en_route", "start", "safe", "returning", "end"]) states.push((await ok(field(r.token, { action: e, event: e, client_event_id: e + "1" }))).operational_status);
  assertEquals(states, ["en_route", "on_mission", "on_mission", "returning", "off_duty"]);
  const again = await ok(field(r.token, { action: "start", client_event_id: "start1" }));
  assertEquals([again.duplicate, (await device(r.id)).active_mission_id], [true, null], "replayed start must not reopen the mission");
  const { count } = await admin.from("rescue_missions").select("id", { count: "exact", head: true }).eq("device_id", r.id);
  assertEquals(count, 1);
});

test("SOS keeps its position and stays open through safe, returning, start and end", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  const s = await ok(field(r.token, { action: "sos", event: "sos", latitude: 27.71, longitude: 85.32, accuracy: 9, battery: 40, client_event_id: "sos1" }));
  const e = await rows(admin.from("rescue_sos_events").select("*").eq("id", s.sos_event_id).single());
  assertEquals([e.latitude, e.longitude, e.battery, e.status, e.verified], [27.71, 85.32, 40, "raised", true]);
  for (const a of ["safe", "returning", "start", "end"]) {
    await ok(field(r.token, { action: a }));
    const d = await device(r.id);
    assertEquals([d.sos, d.sos_status, d.mission_status], [true, "raised", "sos"], a);
  }
  const dup = await ok(field(r.token, { action: "sos", client_event_id: "sos1" }));
  assertEquals([dup.duplicate, dup.sos_event_id], [true, s.sos_event_id]);
  assertEquals((await ok(field(r.token, { action: "sos", client_event_id: "sos2" }))).outcome, "already_open");
});

test("20 copies of one SOS sent at once create one event", async () => {
  const r = await rescuer(boss.token);
  const all = await Promise.all(Array.from({ length: 20 }, () => field(r.token, { action: "sos", client_event_id: "same" })));
  assertEquals(new Set(all.map((x) => x.status)).size, 1);
  const { count } = await admin.from("rescue_sos_events").select("id", { count: "exact", head: true }).eq("device_id", r.id);
  assertEquals(count, 1);
});

test("a pending or held rescuer can still raise SOS, marked unverified", async () => {
  const r = await rescuer(boss.token, { approve: false });
  await ok(field(r.token, { action: "sos", latitude: 27.7, longitude: 85.3 }));
  const snap = await ok(command(boss.token, { action: "snapshot" }));
  assertEquals(snap.sos_events.find((x: Any) => x.device_id === r.id).verified, false);
});

test("SOS: acknowledge and resolve reach the rescuer, and resolve needs a reason", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  await ok(field(r.token, { action: "sos" }));
  assertEquals((await ok(field(r.token, { action: "status" }))).sos_status, "raised");
  await ok(command(boss.token, { action: "ack_sos", device_id: r.id }));
  assertEquals((await ok(field(r.token, { action: "status" }))).sos_status, "acknowledged");
  assertEquals((await command(boss.token, { action: "resolve_sos", device_id: r.id })).status, 400);
  await ok(command(boss.token, { action: "resolve_sos", device_id: r.id, note: "Found and safe" }));
  const s = await ok(field(r.token, { action: "status" }));
  assertEquals([s.sos_status, s.mission_status, s.operational_status], ["resolved", "active", "on_mission"]);
});

test("an SOS that nobody acknowledges is escalated after 90 seconds", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "sos" }));
  const find = async () => (await ok(command(boss.token, { action: "snapshot" }))).sos_events.find((x: Any) => x.device_id === r.id).escalated;
  assertEquals(await find(), false);
  await rows(admin.from("rescue_sos_events").update({ created_at: at(91) }).eq("device_id", r.id));
  assertEquals(await find(), true);
});

test("safety becomes due, then overdue, and SAFE renews it", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  const state = async () => (await ok(field(r.token, { action: "status" }))).safety_status;
  assertEquals(await state(), "safe_confirmed");
  await rows(admin.from("rescue_devices").update({ safe_due_at: at(60) }).eq("id", r.id));
  assertEquals(await state(), "safe_due");
  await rows(admin.from("rescue_devices").update({ safe_due_at: at(3600) }).eq("id", r.id));
  assertEquals(await state(), "safe_overdue");
  await ok(call("rescue-safety-checkin", { action: "safe" }, { "x-device-token": r.token }));
  assertEquals(await state(), "safe_confirmed");
});

test("check-in, case report, photo and message are stored once each", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  for (const body of [
    { action: "checkin", type: "Need medical", note: "one injured", latitude: 27.7, longitude: 85.3, client_event_id: "k1" },
    { action: "case_report", report_type: "missing", description: "Child missing near the river", person_age: 9, client_event_id: "k2" },
    { action: "mission_photo", photo_data_url: PNG, caption: "bridge", client_event_id: "k3" },
    { action: "send_message", message: "Road blocked", client_event_id: "k4" },
  ]) {
    assertEquals([(await ok(field(r.token, body))).duplicate, (await ok(field(r.token, body))).duplicate], [false, true], body.action);
  }
  const snap = await ok(command(boss.token, { action: "snapshot" }));
  assert(snap.checkins.some((c: Any) => c.device_id === r.id && c.checkin_type === "Need medical"), "check-in visible in Command");
  assert(snap.case_reports.some((c: Any) => c.device_id === r.id && c.person_age === 9), "report visible in Command");
  assert(snap.messages.some((c: Any) => c.device_id === r.id && c.message === "Road blocked"), "message visible in Command");
  assertEquals((await field(r.token, { action: "mission_photo", photo_data_url: "data:image/svg+xml;base64,PHN2Zz4=" })).status, 400);
});

test("a message goes through sent, delivered, read and acknowledged", async () => {
  const r = await rescuer(boss.token), other = await rescuer(boss.token);
  await ok(command(boss.token, { action: "send_message", device_id: r.id, message: "Move to camp", priority: "urgent" }));
  const get = () => rows(admin.from("rescue_messages").select("*").eq("device_id", r.id).single());
  assertEquals((await get()).delivered_at, null);
  const m = (await ok(field(r.token, { action: "status" }))).messages[0];
  assert((await get()).delivered_at); assertEquals((await get()).read_at, null);
  assertEquals((await field(other.token, { action: "ack_message", message_id: m.id })).status, 404, "another rescuer");
  await ok(field(r.token, { action: "read_message", message_id: m.id }));
  assert((await get()).read_at); assertEquals((await get()).acknowledged_at, null);
  await ok(field(r.token, { action: "ack_message", message_id: m.id }));
  assert((await get()).acknowledged_at);
});

test("changing the login needs the current code", async () => {
  const r = await rescuer(boss.token);
  assertEquals((await field(r.token, { action: "profile", new_pin: "909192" })).status, 403);
  await ok(field(r.token, { action: "profile", new_pin: "909192", current_pin: r.pin, address: "Pokhara" }));
  await ok(call("rescue-tracker-api", { action: "login", phone: r.phone, pin: "909192" }));
  assertEquals((await device(r.id)).address, "Pokhara");
});

test("held and revoked rescuers lose access", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  await ok(command(boss.token, { action: "set_approval", device_id: r.id, status: "hold" }));
  assertEquals((await field(r.token, { action: "safe" })).data.code, "on_hold");
  await ok(command(boss.token, { action: "set_approval", device_id: r.id, status: "revoked" }));
  assertEquals((await field(r.token, { action: "status" })).status, 401);
  assertEquals((await call("rescue-tracker-api", { action: "login", phone: r.phone, pin: r.pin })).status, 403);
  assertEquals((await device(r.id)).active_mission_id, null);
});

test("account deletion removes personal data and keeps the mission record", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" })); await ok(field(r.token, { action: "end" }));
  assertEquals((await call("rescue-account-delete", { phone: r.phone, pin: "wrong-code", confirm: true })).status, 403);
  await ok(call("rescue-account-delete", { phone: r.phone, pin: r.pin, confirm: true }));
  const d = await device(r.id);
  assertEquals([d.rescuer_name, d.phone, d.address, d.blood_group, d.emergency_contact_phone, d.profile_photo_data_url], ["Deleted responder", null, null, null, null, null]);
  assertEquals((await rows(admin.from("rescue_missions").select("id").eq("device_id", r.id))).length, 1);
});

test("consent, district and leader roster endpoints work", async () => {
  const r = await rescuer(boss.token), h = { "x-device-token": r.token };
  const mate = await rescuer(boss.token, { code: r.code, teamId: r.teamId });
  assertEquals((await ok(call("rescue-deployment-api", { action: "set", deployment_district: "Kaski" }, h))).deployment_district, "Kaski");
  assertEquals((await ok(call("rescue-tracking-consent-api", { action: "get" }, h))).accepted, true);
  assertEquals((await call("rescue-team-leader-roster", {}, h)).status, 403);
  await ok(command(boss.token, { action: "set_leader", team_id: r.teamId, device_id: r.id, make: true }));
  const roster = await ok(call("rescue-team-leader-roster", {}, h));
  assertEquals(roster.members.map((m: Any) => m.id).sort(), [r.id, mate.id].sort());
});

test("push subscription accepts browser push services only", async () => {
  const r = await rescuer(boss.token), h = { "x-device-token": r.token };
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  for (const endpoint of ["http://127.0.0.1:54322/", "https://169.254.169.254/x", "https://fcm.googleapis.com.evil.test/x", "https://fcm.googleapis.com:8443/x"]) {
    assertEquals((await call("rescue-push-subscribe", { action: "subscribe", subscription: { endpoint, keys } }, h)).status, 400, endpoint);
  }
  await ok(call("rescue-push-subscribe", { action: "subscribe", subscription: { endpoint: "https://fcm.googleapis.com/fcm/send/" + r.id, keys } }, h));
  await ok(command(boss.token, { action: "send_message", device_id: r.id, message: "hello" }));
  assertEquals((await rows(admin.from("rescue_push_queue").select("kind").eq("device_id", r.id))).length, 1);
});

test("the scheduler needs its secret and queues one SAFE reminder per step", async () => {
  const r = await rescuer(boss.token);
  await ok(field(r.token, { action: "start" }));
  await rows(admin.from("rescue_devices").update({ safe_due_at: at(60) }).eq("id", r.id));
  assertEquals((await call("rescue-scheduler", {})).status, 401);
  const h = { "x-scheduler-secret": Deno.env.get("SCHEDULER_SECRET")! };
  await ok(call("rescue-scheduler", {}, h)); await ok(call("rescue-scheduler", {}, h));
  assertEquals((await rows(admin.from("rescue_push_queue").select("id").eq("device_id", r.id).eq("kind", "safe_due"))).length, 1);
});

test("malformed and oversized requests get clean errors", async () => {
  const r = await rescuer(boss.token);
  assertEquals((await call("rescue-tracker-api", "{oops", { "x-device-token": r.token })).data.code, "invalid_json");
  assertEquals((await call("rescue-tracker-api", "[1]", { "x-device-token": r.token })).status, 400);
  assertEquals((await call("rescue-tracker-api", { x: "a".repeat(1_300_000) }, { "x-device-token": r.token })).status, 413);
  const bad = await field(r.token, { action: "read_message", message_id: "' or 1=1" });
  assertEquals([bad.status, bad.data.code], [400, "invalid_field"]);
  const cors = await call("rescue-tracker-api", {}, { origin: "https://evil.test" });
  assertEquals(cors.headers.get("access-control-allow-origin"), null);
});

test("where the organization allows it, a valid team code approves at once", async () => {
  const auto = await org("Auto Org");
  await rows(admin.from("rescue_organizations").update({ auto_approve: true }).eq("id", auto.id));
  const chief = await staff(auto.id, "org_admin");
  const r = await rescuer(chief.token, { approve: false });
  assertEquals((await ok(field(r.token, { action: "status" }))).approval_status, "approved");
  const d = await ok(call("rescue-registration-api", { ...r.reg, phone: "9812345670", email: "Person@Example.test" }));
  assertEquals([(await device(d.device_id)).email, d.pending], ["person@example.test", false]);
  assertEquals((await call("rescue-registration-api", { ...r.reg, phone: "9812345671", email: "nope" })).status, 400);
});
