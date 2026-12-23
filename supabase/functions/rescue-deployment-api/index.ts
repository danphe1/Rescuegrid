import { ApiError, serve } from "../_shared/http.ts";
import { db, deviceFrom, q } from "../_shared/db.ts";
import { districts } from "../_shared/districts.ts";
import { str } from "../_shared/validate.ts";

Deno.serve(serve(10_000, async (ctx) => {
  const dev = await deviceFrom(ctx);
  if (ctx.body.action === "get") return { ok: true, deployment_district: dev.deployment_district, districts };
  if (ctx.body.action !== "set") throw new ApiError(400, "unknown_action", "unknown action");
  const d = str(ctx.body.deployment_district, 60);
  if (!districts.includes(d)) throw new ApiError(400, "invalid_field", "Choose a valid Nepal district");
  const now = new Date().toISOString();
  await q(db.from("rescue_devices").update({ deployment_district: d, last_seen_at: now }).eq("id", dev.id));
  await q(db.from("rescue_activity_events").insert({
    device_id: dev.id, event_type: "deployment_district_changed", message: "Deployment district set to " + d,
    latitude: dev.last_lat, longitude: dev.last_long, accuracy: dev.last_accuracy, metadata: { deployment_district: d },
  }));
  return { ok: true, deployment_district: d, server_time: now };
}));
