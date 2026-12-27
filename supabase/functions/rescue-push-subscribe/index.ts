import { ApiError, serve } from "../_shared/http.ts";
import { db, deviceFrom, q, type Row } from "../_shared/db.ts";
import { str } from "../_shared/validate.ts";
import { pushConfigured, vapidPublicKey } from "../_shared/push.ts";

// The server later sends requests to these addresses, so only real browser push services are accepted.
const SERVICES = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];
function pushService(v: unknown): string {
  try {
    const u = new URL(str(v, 1000));
    if (u.protocol === "https:" && !u.port && !u.username && SERVICES.some((s) => s.test(u.hostname))) return u.href;
  } catch { /* falls through */ }
  throw new ApiError(400, "invalid_subscription", "This browser push service is not supported");
}

Deno.serve(serve(10_000, async (ctx) => {
  const action = str(ctx.body.action, 30);
  if (action === "key") return { ok: true, configured: pushConfigured, public_key: vapidPublicKey || null, publicKey: vapidPublicKey || null };
  const dev = await deviceFrom(ctx);
  const sub = (ctx.body.subscription || {}) as Row;
  if (action === "subscribe") {
    const p256dh = str(sub.keys?.p256dh, 200), auth = str(sub.keys?.auth, 100);
    if (!/^[\w-]{80,100}=*$/.test(p256dh) || !/^[\w-]{20,30}=*$/.test(auth)) throw new ApiError(400, "invalid_subscription", "Subscription keys are missing");
    await q(db.from("rescue_push_endpoints").upsert({
      device_id: dev.id, endpoint: pushService(sub.endpoint), p256dh, auth, user_agent: str(ctx.req.headers.get("user-agent"), 200), failures: 0, disabled_at: null, last_error: null,
    }, { onConflict: "endpoint" }));
    return { ok: true, configured: pushConfigured };
  }
  if (action === "unsubscribe") {
    await q(db.from("rescue_push_endpoints").delete().eq("device_id", dev.id).eq("endpoint", str(sub.endpoint ?? ctx.body.endpoint, 1000)));
    return { ok: true };
  }
  throw new ApiError(400, "unknown_action", "unknown action");
}));
