import { ApiError, serve } from "../_shared/http.ts";
import { db, deviceFrom, q, requireApproved, type Row } from "../_shared/db.ts";
import { battery, optStr, position, when } from "../_shared/validate.ts";

// Used by the current live Responder page for its 4-hour acknowledgement and 8-hour SAFE alert.
Deno.serve(serve(20_000, async (ctx) => {
  const dev = await deviceFrom(ctx);
  requireApproved(dev);
  const b = ctx.body as Row, now = new Date().toISOString();
  if (b.action === "ack") {
    await q(db.from("rescue_activity_events").insert({ device_id: dev.id, mission_id: dev.active_mission_id, event_type: "checkin_acknowledged", message: "4-hour check-in acknowledged" }));
    await q(db.from("rescue_devices").update({ last_seen_at: now, last_internet_at: now, last_checkin_ack_at: now }).eq("id", dev.id));
    return { ok: true, server_time: now };
  }
  if (b.action === "safe") {
    const p = position(b);
    const r = await q<Row>(db.rpc("rescue_apply_event", {
      p_device: dev.id, p_event: "safe", p_client_event_id: optStr(b.client_event_id, 100), p_captured_at: when(b.captured_at) || now,
      p_lat: p.lat, p_long: p.long, p_accuracy: p.accuracy, p_battery: battery(b.battery),
    }));
    return { ok: true, server_time: now, ...r };
  }
  throw new ApiError(400, "unknown_action", "unknown action");
}));
