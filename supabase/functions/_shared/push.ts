import webpush from "web-push";
import { db, q, type Row } from "./db.ts";

export const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const privateKey = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const subject = Deno.env.get("VAPID_SUBJECT") || "";
export const pushConfigured = Boolean(vapidPublicKey && privateKey && subject);
if (pushConfigured) webpush.setVapidDetails(subject, vapidPublicKey, privateKey);

// Lock screens show these texts, so they carry no name, place or incident detail.
const TEXT: Record<string, { title: string; body: string }> = {
  message: { title: "Rescue Command", body: "You have a new message. Open the app to read it. / नयाँ सन्देश आएको छ।" },
  urgent: { title: "Urgent: Rescue Command", body: "Open the app and acknowledge now. / एप खोली स्वीकार गर्नुहोस्।" },
  safe_due: { title: "Safety check due", body: "Open the app and confirm that you are safe. / म सुरक्षित छु थिच्नुहोस्।" },
  sos_ack: { title: "Rescue Command", body: "Command has seen your alert. Open the app. / Command ले तपाईंको सूचना देख्यो।" },
};

export async function enqueuePush(rows: { device_id: string; kind: string; message_id?: string; dedupe_key?: string }[]) {
  if (rows.length) await q(db.from("rescue_push_queue").upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true }));
}

const isGone = (status: number) => status === 404 || status === 410;

/** Sends due notifications. "Accepted" means the push service took it, never that a person saw it. */
export async function drainPush(limit = 100): Promise<Row> {
  if (!pushConfigured) return { configured: false, processed: 0 };
  const due = await q<Row[]>(db.from("rescue_push_queue").select("*").is("accepted_at", null).is("failed_at", null)
    .lte("next_attempt_at", new Date().toISOString()).order("created_at").limit(limit));
  let accepted = 0, failed = 0;
  for (const item of due) {
    // Claim the row first, so two workers cannot send the same alert.
    const claim = await q<Row[]>(db.from("rescue_push_queue")
      .update({ attempts: item.attempts + 1, next_attempt_at: new Date(Date.now() + Math.min(3600, 30 * 2 ** item.attempts) * 1000).toISOString() })
      .eq("id", item.id).eq("attempts", item.attempts).select("id"));
    if (!claim.length) continue;
    const targets = await q<Row[]>(db.from("rescue_push_endpoints").select("*").eq("device_id", item.device_id).is("disabled_at", null));
    let ok = false, error = targets.length ? "" : "no active push subscription";
    for (const t of targets) {
      try {
        await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
          JSON.stringify({ ...(TEXT[item.kind] || TEXT.message), kind: item.kind, url: "/rescuer" }), { TTL: 3600, urgency: "high", timeout: 10_000 });
        ok = true;
        await q(db.from("rescue_push_endpoints").update({ last_success_at: new Date().toISOString(), failures: 0, last_error: null }).eq("id", t.id));
      } catch (e) {
        const status = Number((e as Row)?.statusCode || 0);
        error = status ? `push service answered ${status}` : "push service unreachable";
        await q(db.from("rescue_push_endpoints").update({
          failures: t.failures + 1, last_error: error, disabled_at: isGone(status) ? new Date().toISOString() : null,
        }).eq("id", t.id));
      }
    }
    const giveUp = !ok && (!targets.length || item.attempts + 1 >= 6);
    await q(db.from("rescue_push_queue").update(ok ? { accepted_at: new Date().toISOString(), last_error: null }
      : { last_error: error, failed_at: giveUp ? new Date().toISOString() : null }).eq("id", item.id));
    ok ? accepted++ : failed++;
  }
  return { configured: true, processed: due.length, accepted, failed };
}
