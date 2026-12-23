import { createClient } from "@supabase/supabase-js";
import { ApiError, type Ctx } from "./http.ts";
import { randomToken, sha256 } from "./crypto.ts";

// deno-lint-ignore no-explicit-any
export type Row = Record<string, any>;

export const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Unwraps a PostgREST result, so that no database error can be ignored by accident. */
export async function q<T = Row>(p: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) {
    if (error.code === "22023") throw new ApiError(400, "invalid_request", error.message);
    throw new Error(`${error.code || "db"}: ${error.message}`);
  }
  return data as T;
}

/** Reads every page. PostgREST caps one response, and a cut-off roster would hide people. */
export async function all<T = Row>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>, max = 20_000): Promise<T[]> {
  const out: T[] = [];
  while (out.length < max) {
    const page = await q<T[]>(build(out.length, out.length + 999));
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

export async function rateLimit(bucket: string, max: number, windowSeconds: number) {
  const hits = await q<number>(db.rpc("rescue_rate_hit", { p_bucket: bucket, p_window_seconds: windowSeconds }));
  if (hits > max) throw new ApiError(429, "rate_limited", "Too many attempts. Please wait and try again.", { retry_after: windowSeconds });
}

export async function audit(entry: {
  org_id?: string | null; actor_type: "user" | "device" | "system"; actor_id?: string | null; action: string;
  target_type?: string; target_id?: string | null; outcome?: string; correlation_id?: string; details?: Row;
}) {
  await q(db.from("rescue_audit_log").insert(entry));
}

/** Finds the approved, held or pending device behind a device token. Revoked devices never match. */
export async function deviceFrom(ctx: Ctx): Promise<Row> {
  const raw = ctx.req.headers.get("x-device-token") || "";
  if (!/^[a-f0-9]{64}$/.test(raw)) throw new ApiError(401, "device_token_required", "Sign in on this device first");
  const dev = await q<Row | null>(db.from("rescue_devices").select("*,home:rescue_teams!rescue_devices_team_id_fkey(org_id)").eq("token_hash", await sha256(raw)).maybeSingle());
  if (!dev || !dev.active || dev.approval_status === "revoked") throw new ApiError(401, "invalid_device", "This device is no longer signed in");
  dev.org_id = dev.home?.org_id ?? null;
  return dev;
}
export function requireApproved(dev: Row) {
  if (dev.approval_status === "approved") return;
  throw new ApiError(403, dev.approval_status === "hold" ? "on_hold" : "pending_approval",
    dev.approval_status === "hold" ? "account on hold" : "awaiting coordinator approval", { approval_status: dev.approval_status });
}

/** token_hash cannot be empty, so signing out stores the hash of a token that nobody has. */
export const noToken = () => sha256(randomToken());
