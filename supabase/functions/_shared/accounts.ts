import { ApiError, type Ctx } from "./http.ts";
import { all, audit, db, q, rateLimit, type Row } from "./db.ts";
import { hashPin, randomToken, sha256, verifyPin } from "./crypto.ts";
import { email, image, nepalMobile, phoneKey, required, str } from "./validate.ts";
import { districts } from "./districts.ts";

export const TERMS_VERSION = "2026-08-30-v3";

/** Phone numbers were stored with free formatting, so compare digits only. */
export async function findByPhone(key: string): Promise<Row | null> {
  const last = key.slice(-10);
  const rows = await all<Row>((a, b) => db.from("rescue_devices").select("*").not("phone", "is", null)
    .ilike("phone", `%${last.slice(-4)}%`).order("active", { ascending: false }).order("joined_at", { ascending: false }).order("id").range(a, b));
  return rows.find((r) => phoneKey(r.phone) === key) || null;
}

async function limitGuessing(ctx: Ctx, key: string) {
  await rateLimit(`login-ip:${ctx.ip}`, 60, 900);
  await rateLimit(`login-phone:${key}`, 8, 900);
}

async function issueToken(dev: Row, label: string): Promise<string> {
  const raw = randomToken();
  await q(db.from("rescue_devices").update({
    token_hash: await sha256(raw), device_label: label || "Returning device", last_seen_at: new Date().toISOString(),
  }).eq("id", dev.id));
  return raw;
}

const teamOf = (id: string | null) =>
  id ? q<Row | null>(db.from("rescue_teams").select("id,name,checkin_minutes,org_id").eq("id", id).maybeSingle()) : Promise.resolve(null);

/** Checks a phone number and rescuer code. The same answer covers "no such phone" and "wrong code". */
export async function authenticate(ctx: Ctx): Promise<Row> {
  const key = phoneKey(ctx.body.phone), pin = str(ctx.body.pin, 128);
  if (!key || !pin) throw new ApiError(400, "invalid_field", "phone number and rescuer code are required");
  await limitGuessing(ctx, key);
  const dev = await findByPhone(key);
  const check = await verifyPin(pin, dev?.active ? dev.rescuer_pin_hash : null);
  if (!dev || !check.ok) {
    await audit({ actor_type: "device", actor_id: dev?.id, action: "login", outcome: "denied", correlation_id: ctx.correlationId });
    throw new ApiError(403, "bad_credentials", "Phone number or rescuer code is incorrect");
  }
  if (check.upgrade) await q(db.from("rescue_devices").update({ rescuer_pin_hash: await hashPin(pin) }).eq("id", dev.id));
  return dev;
}

export async function login(ctx: Ctx) {
  const dev = await authenticate(ctx);
  const token = await issueToken(dev, str(ctx.body.device_label, 120));
  const team = await teamOf(dev.team_id);
  await audit({ org_id: team?.org_id, actor_type: "device", actor_id: dev.id, action: "login", correlation_id: ctx.correlationId });
  return {
    ok: true, pending: dev.approval_status !== "approved", approval_status: dev.approval_status, mission_status: dev.mission_status,
    active_mission_id: dev.active_mission_id, device_id: dev.id, device_token: token, team, rescuer_name: dev.rescuer_name,
  };
}

export async function register(ctx: Ctx) {
  const b = ctx.body;
  const code = required(b.team_code, "team code", 100), name = required(b.name, "full name", 120, 2);
  const address = required(b.address, "address", 300), blood = required(b.blood_group, "blood group", 10);
  const district = str(b.deployment_district, 60), contact = required(b.emergency_contact_name, "emergency contact name", 120, 2);
  const pin = str(b.pin, 128), key = phoneKey(b.phone);
  if (!districts.includes(district)) throw new ApiError(400, "invalid_field", "Choose a valid Nepal district", { field: "deployment_district" });
  if (!nepalMobile(b.phone)) throw new ApiError(400, "invalid_field", "Enter a valid 10-digit Nepal mobile number starting with 96, 97, or 98.", { field: "phone" });
  if (!nepalMobile(b.emergency_contact_phone)) throw new ApiError(400, "invalid_field", "Emergency contact must be a valid 10-digit Nepal mobile number.", { field: "emergency_contact_phone" });
  if (!/^\p{L}[\p{L}\p{M}\s.'-]*$/u.test(contact)) throw new ApiError(400, "invalid_field", "Emergency contact name can contain letters and spaces only.", { field: "emergency_contact_name" });
  if (pin.length < 6 || /^(\d)\1+$/.test(pin) || ["123456", "654321", "12345678"].includes(pin)) {
    throw new ApiError(400, "weak_code", "Choose a rescuer code of at least 6 characters that is not a simple pattern.", { field: "pin" });
  }
  if (str(b.email) && !email(b.email)) throw new ApiError(400, "invalid_field", "Enter a valid email address or leave it empty.", { field: "email" });
  const photo = image(b.profile_photo_data_url);
  if (!photo) throw new ApiError(400, "invalid_photo", "A JPEG, PNG or WebP profile photo under 500 KB is required.", { field: "profile_photo_data_url" });
  if (b.tracking_terms_accepted !== true || b.location_permission_confirmed !== true) {
    throw new ApiError(400, "consent_required", "Location tracking consent and location permission are required.");
  }
  await rateLimit(`register-ip:${ctx.ip}`, 40, 3600);

  const team = await q<Row | null>(db.from("rescue_teams").select("id,name,checkin_minutes,org_id,join_code_expires_at,org:rescue_organizations(auto_approve)")
    .eq("join_code_hash", await sha256(code)).eq("active", true).is("archived_at", null).maybeSingle());
  if (!team || (team.join_code_expires_at && new Date(team.join_code_expires_at) < new Date())) {
    await rateLimit(`team-code-ip:${ctx.ip}`, 15, 3600);
    throw new ApiError(403, "invalid_team_code", "Invalid or expired team code.");
  }

  const existing = await findByPhone(key);
  if (existing) {
    await limitGuessing(ctx, key);
    const { ok } = await verifyPin(pin, existing.rescuer_pin_hash);
    if (!ok || !existing.active || existing.approval_status === "revoked") {
      throw new ApiError(409, "already_registered", "This phone number is already registered. Use Rescuer Login, or contact Rescue Command.", { already_registered: true });
    }
    return { ...(await login(ctx)), already_registered: true };
  }

  // A valid team code approves the rescuer only where the organization chose that.
  const approved = team.org?.auto_approve === true, status = approved ? "approved" : "pending";
  const token = randomToken(), now = new Date().toISOString();
  const { data, error } = await db.from("rescue_devices").insert({
    team_id: team.id, rescuer_name: name, phone: key, address, blood_group: blood, emergency_contact_name: contact,
    emergency_contact_phone: phoneKey(b.emergency_contact_phone), profile_photo_data_url: photo, profile_updated_at: now,
    rescuer_pin_hash: await hashPin(pin), token_hash: await sha256(token), mission_status: "pending", approval_status: status, approved_at: approved ? now : null,
    email: email(b.email), email_notifications_enabled: Boolean(email(b.email)) && b.email_notifications_enabled === true,
    device_label: str(b.device_label, 120) || null, deployment_district: district, tracking_terms_accepted_at: now,
    tracking_terms_version: TERMS_VERSION, location_permission_confirmed: true,
  }).select("id").single();
  if (error?.code === "23505") throw new ApiError(409, "already_registered", "This phone number is already registered.", { already_registered: true });
  if (error) throw new Error(error.message);
  const note = approved ? "Registered and approved with a valid team code" : "New rescuer registration awaiting coordinator approval";
  await q(db.from("rescue_device_audit").insert({ device_id: data.id, action: approved ? "approved" : "registered", note }));
  await q(db.from("rescue_activity_events").insert({ device_id: data.id, event_type: "registered", message: note, metadata: { team_id: team.id } }));
  await audit({ org_id: team.org_id, actor_type: "device", actor_id: data.id, action: "register", details: { approval_status: status }, correlation_id: ctx.correlationId });
  return {
    ok: true, pending: !approved, approval_status: status, mission_status: "pending", device_id: data.id, device_token: token, rescuer_name: name,
    team: { id: team.id, name: team.name, checkin_minutes: team.checkin_minutes }, message: approved ? "Registration approved. You can use the app now." : "Request sent. Waiting for Command approval.",
  };
}
