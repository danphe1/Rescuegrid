import { ApiError, serve } from "../_shared/http.ts";
import { audit, db, noToken, q } from "../_shared/db.ts";
import { authenticate } from "../_shared/accounts.ts";

/** Removes personal data and keeps the de-identified incident record, as the privacy policy says. */
Deno.serve(serve(10_000, async (ctx) => {
  if (ctx.body.confirm !== true) throw new ApiError(400, "confirm_required", "Confirm that you want to delete the account");
  const dev = await authenticate(ctx);
  if (dev.active_mission_id || dev.sos) throw new ApiError(409, "mission_active", "End the active mission first. An open SOS must be resolved by Command.");
  const now = new Date().toISOString();
  await q(db.from("rescue_teams").update({ leader_device_id: null }).eq("leader_device_id", dev.id));
  await q(db.from("rescue_push_endpoints").delete().eq("device_id", dev.id));
  await q(db.from("rescue_push_subscriptions").delete().eq("device_id", dev.id));
  await q(db.from("rescue_messages").delete().eq("device_id", dev.id));
  await q(db.from("rescue_mission_photos").delete().eq("device_id", dev.id));
  await q(db.from("rescue_devices").update({
    rescuer_name: "Deleted responder", phone: null, address: null, blood_group: null, emergency_contact_name: null, emergency_contact_phone: null,
    profile_photo_data_url: null, rescuer_pin_hash: null, token_hash: await noToken(), pin_hash: null, device_fingerprint: null, email: null, email_notifications_enabled: false, mission_report: null, last_lat: null, last_long: null, last_accuracy: null, device_label: null, last_note: null, active: false, approval_status: "revoked", revoked_at: now,
  }).eq("id", dev.id));
  await audit({ actor_type: "device", actor_id: dev.id, action: "account_deleted", correlation_id: ctx.correlationId });
  return { ok: true, message: "Your profile and contact data have been deleted." };
}));
