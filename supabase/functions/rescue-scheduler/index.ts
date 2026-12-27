import { ApiError, serve } from "../_shared/http.ts";
import { all, db, q, type Row } from "../_shared/db.ts";
import { safeEqual } from "../_shared/crypto.ts";
import { drainPush, enqueuePush } from "../_shared/push.ts";

// Call this once a minute from a trusted scheduler with the x-scheduler-secret header.
Deno.serve(serve(2_000, async (ctx) => {
  const secret = Deno.env.get("SCHEDULER_SECRET") || "";
  if (secret.length < 24 || !safeEqual(ctx.req.headers.get("x-scheduler-secret") || "", secret)) throw new ApiError(401, "unauthorized", "Not allowed");
  const now = new Date();
  const due = await all<Row>((a, b) => db.from("rescue_devices").select("id,safe_due_at").eq("active", true).eq("sos", false)
    .not("active_mission_id", "is", null).lte("safe_due_at", now.toISOString()).order("id").range(a, b));
  // One reminder per due time and 30-minute step.
  await enqueuePush(due.map((d) => ({
    device_id: d.id, kind: "safe_due", dedupe_key: `safe:${d.id}:${d.safe_due_at}:${Math.floor((now.getTime() - new Date(d.safe_due_at).getTime()) / 1_800_000)}`,
  })));
  const push = await drainPush();
  await q(db.from("rescue_rate_limits").delete().lt("window_start", new Date(now.getTime() - 2 * 86_400_000).toISOString()));
  await q(db.from("rescue_client_events").delete().lt("received_at", new Date(now.getTime() - 90 * 86_400_000).toISOString()));
  return { ok: true, safe_due: due.length, push };
}));
