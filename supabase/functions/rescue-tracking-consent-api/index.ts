import { ApiError, serve } from "../_shared/http.ts";
import { db, deviceFrom, q } from "../_shared/db.ts";
import { required } from "../_shared/validate.ts";

Deno.serve(serve(10_000, async (ctx) => {
  const dev = await deviceFrom(ctx);
  if (ctx.body.action === "get") {
    return { ok: true, accepted: Boolean(dev.tracking_terms_accepted_at), accepted_at: dev.tracking_terms_accepted_at, version: dev.tracking_terms_version, location_permission_confirmed: Boolean(dev.location_permission_confirmed) };
  }
  if (ctx.body.action !== "accept") throw new ApiError(400, "unknown_action", "unknown action");
  const version = required(ctx.body.version, "terms version", 60);
  if (ctx.body.location_permission_confirmed !== true) throw new ApiError(400, "consent_required", "location permission must be confirmed");
  const now = new Date().toISOString();
  await q(db.from("rescue_devices").update({ tracking_terms_accepted_at: now, tracking_terms_version: version, location_permission_confirmed: true, last_seen_at: now }).eq("id", dev.id));
  await q(db.from("rescue_activity_events").insert({ device_id: dev.id, event_type: "tracking_terms_accepted", message: "Operational location tracking terms accepted", metadata: { version } }));
  return { ok: true, accepted: true, accepted_at: now, version };
}));
