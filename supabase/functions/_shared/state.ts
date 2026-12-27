import type { Row } from "./db.ts";

export const SOS_ESCALATE_SECONDS = 90;

/** Safety state from facts at read time, so an overdue rescuer shows even when no job has run. */
export function safety(d: Row, graceMinutes = 30, now = Date.now()): string {
  if (d.sos) return "sos";
  if (!d.active_mission_id || !d.safe_due_at) return "safe_confirmed";
  const due = new Date(d.safe_due_at).getTime();
  return now > due + graceMinutes * 60_000 ? "safe_overdue" : now > due ? "safe_due" : "safe_confirmed";
}

export function tracking(d: Row, now = Date.now()) {
  const age = d.last_gps_at ? Math.max(0, Math.round((now - new Date(d.last_gps_at).getTime()) / 1000)) : null;
  const net = d.last_internet_at || d.last_seen_at;
  const online = Boolean(net && now - new Date(net).getTime() < 180_000);
  const expected = Boolean(d.active_mission_id) || Boolean(d.sos);
  const health = !expected ? "INACTIVE" : age === null || age > 600 ? "LOST" : age > 180 ? "DELAYED" : "LIVE";
  return { gps_age_seconds: age, online, tracking_health: health, tracking_lost: health === "LOST" };
}

/** Text that starts with a formula character runs as a formula in a spreadsheet. */
export function csv(rows: Row[], columns: string[]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (typeof v !== "number" && /^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "\ufeff" + [columns.join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
