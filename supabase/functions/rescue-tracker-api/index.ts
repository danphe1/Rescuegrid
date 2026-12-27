import { ApiError, type Ctx, serve } from "../_shared/http.ts";
import { audit, db, deviceFrom, noToken, q, rateLimit, requireApproved, type Row } from "../_shared/db.ts";
import { login, register } from "../_shared/accounts.ts";
import { hashPin, verifyPin } from "../_shared/crypto.ts";
import { battery, email, image, nepalMobile, oneOf, optNum, optStr, optUuid, phoneKey, position, required, str, uuid, when } from "../_shared/validate.ts";
import { safety } from "../_shared/state.ts";

const MISSION_EVENTS = ["en_route", "start", "safe", "returning", "sos", "end"];
const PRIORITIES = ["normal", "urgent", "emergency"] as const;
const MAX_POINTS = 3000;
const eventId = (b: Row) => optStr(b.client_event_id, 100);
/** Capture time from the phone, never in the future. */
const captured = (v: unknown) => {
  const iso = when(v), now = new Date().toISOString();
  return !iso || iso > now ? now : iso;
};

async function activity(dev: Row, type: string, message: string | null, p: Row = {}, metadata: Row = {}) {
  await q(db.from("rescue_activity_events").insert({
    device_id: dev.id, mission_id: dev.active_mission_id, event_type: type, message: message?.slice(0, 3000) ?? null,
    latitude: p.lat ?? dev.last_lat, longitude: p.long ?? dev.last_long, accuracy: p.lat != null ? p.accuracy : dev.last_accuracy, metadata,
  }));
}

/** Runs an insert that a retry may repeat. Returns false when this event is already stored. */
async function insertOnce(table: string, row: Row): Promise<boolean> {
  const { error } = await db.from(table).insert(row);
  if (error?.code === "23505") return false;
  if (error) throw new Error(`${error.code}: ${error.message}`);
  return true;
}

async function status(dev: Row) {
  const [team, assignment, messages, sos] = await Promise.all([
    dev.team_id ? q<Row | null>(db.from("rescue_teams").select("id,name,checkin_minutes,leader_device_id,org:rescue_organizations(id,name,safe_grace_minutes)").eq("id", dev.team_id).maybeSingle()) : null,
    q<Row[]>(db.from("rescue_assignments").select("*,asset:rescue_assets(id,asset_type,name,identifier),incident:rescue_incidents(id,name,severity,status)")
      .eq("device_id", dev.id).in("status", ["assigned", "accepted", "active"]).order("assigned_at", { ascending: false }).limit(1)),
    q<Row[]>(db.from("rescue_messages").select("id,message,priority,created_at,delivered_at,read_at,acknowledged_at,sender_type,team_id,device_id")
      .eq("device_id", dev.id).neq("sender_type", "rescuer").is("cancelled_at", null).order("created_at", { ascending: false }).limit(50)),
    q<Row[]>(db.from("rescue_sos_events").select("id,status,raised_at,acknowledged_at").eq("device_id", dev.id).neq("status", "resolved").order("raised_at", { ascending: false }).limit(1)),
  ]);
  const now = new Date().toISOString();
  const undelivered = messages.filter((m) => !m.delivered_at).map((m) => m.id);
  if (undelivered.length) await q(db.from("rescue_messages").update({ delivered_at: now }).in("id", undelivered));
  await q(db.from("rescue_devices").update({ last_seen_at: now, last_internet_at: now }).eq("id", dev.id));
  const a = assignment[0];
  return {
    ok: true, server_time: now, device_id: dev.id, rescuer_name: dev.rescuer_name, phone: dev.phone, approval_status: dev.approval_status,
    mission_status: dev.mission_status, operational_status: dev.operational_status, safety_status: safety(dev, team?.org?.safe_grace_minutes),
    safe_due_at: dev.safe_due_at, last_safe_at: dev.last_safe_at, sos_status: dev.sos_status, sos_event_id: sos[0]?.id ?? null,
    sos_raised_at: dev.sos_raised_at, sos_acknowledged_at: dev.sos_acknowledged_at, sos_resolved_at: dev.sos_resolved_at,
    active_mission_id: dev.active_mission_id, team_id: dev.team_id,
    team: team && { id: team.id, name: team.name, checkin_minutes: team.checkin_minutes, is_leader: team.leader_device_id === dev.id, organization: team.org?.name },
    assignment: a ? { ...a, incident_name: a.incident?.name || a.incident_name } : null,
    // Unread first, then newest. Older clients show this list as "unread", so read items carry read_at.
    messages: [...messages].sort((x, y) => Number(Boolean(x.read_at)) - Number(Boolean(y.read_at))),
    last_position: dev.last_lat == null ? null : { latitude: dev.last_lat, longitude: dev.last_long, accuracy: dev.last_accuracy, captured_at: dev.last_gps_at, battery: dev.battery },
    profile: {
      rescuer_name: dev.rescuer_name, phone: dev.phone, address: dev.address, email: dev.email, blood_group: dev.blood_group, deployment_district: dev.deployment_district,
      emergency_contact_name: dev.emergency_contact_name, emergency_contact_phone: dev.emergency_contact_phone, profile_photo_data_url: dev.profile_photo_data_url,
    },
  };
}

async function ingest(dev: Row, points: unknown[]) {
  if (points.length > MAX_POINTS) throw new ApiError(413, "too_many_points", `Send at most ${MAX_POINTS} points at once`);
  const clean = points.filter((p): p is Row => Boolean(p) && typeof p === "object").map((p) => ({
    recorded_at: when(p.recorded_at ?? p.captured_at), latitude: optNum(p.latitude), longitude: optNum(p.longitude), accuracy: optNum(p.accuracy),
    battery: optNum(p.battery), event_type: str(p.event_type, 30), note: optStr(p.note), offline: p.offline === true, client_event_id: optStr(p.client_event_id, 100),
  }));
  return await q<Row>(db.rpc("rescue_ingest_locations", { p_device: dev.id, p_points: clean }));
}

async function applyEvent(dev: Row, event: string, b: Row, ctx: Ctx) {
  const points = Array.isArray(b.points) ? b.points : [];
  // The current web client sends SOS and SAFE positions as points, newest last.
  const p = position(b).lat !== null ? position(b) : position((points.at(-1) as Row) || {});
  const result = await q<Row>(db.rpc("rescue_apply_event", {
    p_device: dev.id, p_event: event, p_client_event_id: eventId(b), p_captured_at: captured(b.captured_at ?? b.created_at),
    p_note: optStr(b.note, 3000), p_lat: p.lat, p_long: p.long, p_accuracy: p.accuracy, p_battery: battery(b.battery),
  }));
  // Points follow the event, so that a start opens the mission first and the position of an SOS is kept.
  const gps = points.length ? await ingest(dev, points) : undefined;
  if (event === "sos" && !result.duplicate) {
    await audit({ org_id: dev.org_id, actor_type: "device", actor_id: dev.id, action: "sos_raised", target_type: "sos", target_id: result.sos_event_id, outcome: result.outcome, correlation_id: ctx.correlationId });
  }
  return { ok: true, server_time: new Date().toISOString(), received: points.length, gps, ...result };
}

Deno.serve(serve(1_200_000, async (ctx) => {
  const b = ctx.body as Row;
  const action = str(b.action, 40);
  if (action === "login") return await login(ctx);
  if (action === "register") return await register(ctx);

  const dev = await deviceFrom(ctx);
  // Older clients send action "update" with the real event beside it.
  const event = str(b.event, 40);
  const op = ["update", "location"].includes(action) ? event || "location" : action;

  if (op === "status") return await status(dev);
  if (op === "logout") {
    await q(db.from("rescue_devices").update({ token_hash: await noToken() }).eq("id", dev.id));
    await q(db.from("rescue_push_endpoints").delete().eq("device_id", dev.id));
    await audit({ org_id: dev.org_id, actor_type: "device", actor_id: dev.id, action: "logout", correlation_id: ctx.correlationId });
    return { ok: true };
  }
  // SOS is open to every signed-in device, also while approval is pending or on hold.
  // Command sees such an alert marked as unverified. It is never rate limited.
  if (op === "sos") return await applyEvent(dev, "sos", b, ctx);

  if (op === "read_message" || op === "ack_message") {
    const id = uuid(b.message_id, "message_id"), now = new Date().toISOString();
    const m = await q<Row | null>(db.from("rescue_messages").select("id,read_at,acknowledged_at").eq("id", id).eq("device_id", dev.id).maybeSingle());
    if (!m) throw new ApiError(404, "not_found", "Message not found");
    const patch: Row = {};
    if (!m.read_at) patch.read_at = now;
    if (op === "ack_message" && !m.acknowledged_at) patch.acknowledged_at = now;
    if (Object.keys(patch).length) await q(db.from("rescue_messages").update(patch).eq("id", id));
    if (patch.acknowledged_at) await activity(dev, "message_acknowledged", "Coordinator message acknowledged", {}, { message_id: id });
    return { ok: true };
  }

  requireApproved(dev);
  if (MISSION_EVENTS.includes(op)) return await applyEvent(dev, op, b, ctx);

  switch (op) {
    case "location": {
      const gps = await ingest(dev, Array.isArray(b.points) ? b.points : [b]);
      return { ok: true, event: "location", server_time: new Date().toISOString(), mission_status: dev.mission_status, active_mission_id: dev.active_mission_id, ...gps };
    }
    case "note":
    case "report": {
      const note = required(b.note, op === "report" ? "mission report" : "note", 3000);
      const p = position(b);
      if (op === "report") {
        const m = dev.active_mission_id ? dev.active_mission_id
          : (await q<Row[]>(db.from("rescue_missions").select("id").eq("device_id", dev.id).order("started_at", { ascending: false }).limit(1)))[0]?.id ?? null;
        await q(db.from("rescue_mission_reports").insert({
          device_id: dev.id, mission_id: m, report_text: note, latitude: p.lat ?? dev.last_lat, longitude: p.long ?? dev.last_long,
          accuracy: p.lat !== null ? p.accuracy : dev.last_accuracy, mission_started_at: dev.mission_started_at, mission_ended_at: dev.mission_ended_at,
        }));
        await q(db.from("rescue_devices").update({ mission_report: note, mission_reported_at: new Date().toISOString() }).eq("id", dev.id));
      } else await q(db.from("rescue_devices").update({ last_note: note.slice(0, 500) }).eq("id", dev.id));
      await activity(dev, op, note, p, { captured_at: captured(b.captured_at) });
      if (Array.isArray(b.points) && b.points.length) await ingest(dev, b.points);
      return { ok: true, event: op, mission_status: dev.mission_status, active_mission_id: dev.active_mission_id };
    }
    case "checkin": {
      const type = required(b.type, "check-in type", 80), p = position(b), at = captured(b.captured_at);
      const stored = await insertOnce("rescue_checkins", {
        device_id: dev.id, mission_id: dev.active_mission_id, assignment_id: optUuid(b.assignment_id, "assignment_id"), checkin_type: type,
        note: optStr(b.note, 3000), latitude: p.lat, longitude: p.long, accuracy: p.accuracy, battery: battery(b.battery), captured_at: at, client_event_id: eventId(b) ?? crypto.randomUUID(),
      });
      if (stored) await activity(dev, "checkin", [type, str(b.note, 2000)].filter(Boolean).join(": "), p, { captured_at: at });
      return { ok: true, duplicate: !stored };
    }
    case "case_report": {
      const p = position(b), at = captured(b.captured_at);
      const type = oneOf(b.report_type, ["rescue", "missing", "found", "relief"] as const, "report type");
      const assignment = (await q<Row[]>(db.from("rescue_assignments").select("incident_ref").eq("device_id", dev.id).in("status", ["assigned", "accepted", "active"]).order("assigned_at", { ascending: false }).limit(1)))[0];
      const age = optNum(b.person_age), people = optNum(b.people_count);
      if ((age !== null && (age < 0 || age > 130)) || (people !== null && (people < 0 || people > 100_000))) throw new ApiError(400, "invalid_field", "Check the age and the number of people");
      const stored = await insertOnce("rescue_case_reports", {
        org_id: dev.org_id, incident_ref: assignment?.incident_ref ?? null, device_id: dev.id, report_type: type,
        person_name: optStr(b.person_name, 200), person_age: age === null ? null : Math.round(age), people_count: people === null ? null : Math.round(people),
        description: required(b.description, "description", 3000), contact_phone: optStr(b.contact_phone, 40), place: optStr(b.place, 300),
        latitude: p.lat, longitude: p.long, client_event_id: eventId(b) ?? crypto.randomUUID(), captured_at: at,
      });
      if (stored) await activity(dev, "case_report", `${type} report submitted`, p);
      return { ok: true, duplicate: !stored };
    }
    case "send_message": {
      const message = required(b.message, "message", 3000);
      await rateLimit(`message:${dev.id}`, 60, 3600);
      const stored = await insertOnce("rescue_messages", {
        device_id: dev.id, team_id: dev.team_id, sender_type: "rescuer", message, priority: b.priority ? oneOf(b.priority, PRIORITIES, "priority") : "normal", client_event_id: eventId(b) ?? crypto.randomUUID(),
      });
      if (stored) await activity(dev, "message_to_command", message);
      return { ok: true, duplicate: !stored };
    }
    case "mission_photo": {
      const photo = image(b.photo_data_url);
      if (!photo) throw new ApiError(400, "invalid_photo", "Send a JPEG, PNG or WebP photo under 500 KB");
      await rateLimit(`photo:${dev.id}`, 120, 3600);
      const p = position(b), caption = optStr(b.caption);
      const stored = await insertOnce("rescue_mission_photos", {
        device_id: dev.id, mission_id: dev.active_mission_id, photo_data_url: photo, caption, latitude: p.lat, longitude: p.long, accuracy: p.accuracy,
        captured_at: captured(b.captured_at), uploaded_at: new Date().toISOString(), client_event_id: eventId(b) ?? crypto.randomUUID(),
      });
      if (stored) await activity(dev, "mission_photo", caption || "Mission photo uploaded", p);
      return { ok: true, duplicate: !stored };
    }
    case "profile": {
      const patch: Row = { profile_updated_at: new Date().toISOString() };
      for (const [from, to, max] of [["name", "rescuer_name", 120], ["address", "address", 300], ["blood_group", "blood_group", 10], ["emergency_contact_name", "emergency_contact_name", 120]] as const) {
        const v = str(b[from], max);
        if (v) patch[to] = v;
      }
      if (b.email !== undefined) {
        if (str(b.email) && !email(b.email)) throw new ApiError(400, "invalid_field", "Enter a valid email address or leave it empty", { field: "email" });
        Object.assign(patch, { email: email(b.email), email_verified_at: null });
      }
      if (str(b.emergency_contact_phone)) {
        if (!nepalMobile(b.emergency_contact_phone)) throw new ApiError(400, "invalid_field", "Emergency contact must be a valid Nepal mobile number");
        patch.emergency_contact_phone = phoneKey(b.emergency_contact_phone);
      }
      const newPin = str(b.new_pin, 128);
      const newPhone = phoneKey(b.phone);
      const phoneChanges = Boolean(newPhone) && newPhone !== phoneKey(dev.phone);
      // The phone number and code are the login, so a stolen unlocked phone must not be able to change them.
      if (newPin || phoneChanges) {
        await rateLimit(`login-phone:${phoneKey(dev.phone)}`, 8, 900);
        if (!(await verifyPin(str(b.current_pin, 128), dev.rescuer_pin_hash)).ok) throw new ApiError(403, "bad_credentials", "Enter your current rescuer code to change the login");
        if (newPin) {
          if (newPin.length < 6 || /^(\d)\1+$/.test(newPin)) throw new ApiError(400, "weak_code", "Choose a code of at least 6 characters");
          patch.rescuer_pin_hash = await hashPin(newPin);
        }
        if (phoneChanges) {
          if (!nepalMobile(newPhone)) throw new ApiError(400, "invalid_field", "Enter a valid Nepal mobile number");
          patch.phone = newPhone;
        }
      }
      if (b.profile_photo_data_url) {
        const photo = image(b.profile_photo_data_url);
        if (!photo) throw new ApiError(400, "invalid_photo", "Send a JPEG, PNG or WebP photo under 500 KB");
        patch.profile_photo_data_url = photo;
      }
      const { error } = await db.from("rescue_devices").update(patch).eq("id", dev.id);
      if (error?.code === "23505") throw new ApiError(409, "phone_in_use", "This phone number is already registered");
      if (error) throw new Error(error.message);
      await activity(dev, "profile_updated", "Rescuer profile updated");
      return { ok: true };
    }
    default:
      throw new ApiError(400, "unknown_action", "Unknown action");
  }
}));
