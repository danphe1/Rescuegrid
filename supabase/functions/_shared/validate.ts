import { ApiError } from "./http.ts";

export const str = (v: unknown, max = 500): string =>
  v === undefined || v === null || typeof v === "object" ? "" : String(v).trim().slice(0, max);
export const optStr = (v: unknown, max = 500): string | null => str(v, max) || null;
export const optNum = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v: unknown, field: string): string {
  const s = str(v, 64);
  if (!UUID.test(s)) throw new ApiError(400, "invalid_field", `${field} is not valid`, { field });
  return s;
}
export const optUuid = (v: unknown, field: string): string | null => (str(v, 64) ? uuid(v, field) : null);
export function oneOf<T extends string>(v: unknown, options: readonly T[], field: string): T {
  const s = str(v, 60) as T;
  if (!options.includes(s)) throw new ApiError(400, "invalid_field", `${field} must be one of: ${options.join(", ")}`, { field });
  return s;
}
export function required(v: unknown, field: string, max = 500, min = 1): string {
  const s = str(v, max);
  if (s.length < min) throw new ApiError(400, "invalid_field", `${field} is required`, { field });
  return s;
}
/** Accepts ISO text or epoch milliseconds. Returns null when missing or unreadable. */
export function when(v: unknown): string | null {
  if (v === undefined || v === null || v === "") return null;
  const d = new Date(typeof v === "number" ? v : /^\d{12,14}$/.test(String(v)) ? Number(v) : String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
export function position(b: Record<string, unknown>) {
  const lat = optNum(b.latitude), long = optNum(b.longitude);
  const ok = lat !== null && long !== null && Math.abs(lat) <= 90 && Math.abs(long) <= 180 && !(lat === 0 && long === 0);
  return { lat: ok ? lat : null, long: ok ? long : null, accuracy: ok ? optNum(b.accuracy) : null };
}
export function battery(v: unknown): number | null {
  const n = optNum(v);
  return n === null ? null : Math.max(0, Math.min(100, Math.round(n)));
}
export function email(v: unknown): string | null {
  const s = str(v, 200).toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) ? s : null;
}
export const phoneKey = (v: unknown) => str(v, 40).replace(/\D/g, "").replace(/^977(?=\d{10}$)/, "");
export const nepalMobile = (v: unknown) => /^(96|97|98)\d{8}$/.test(phoneKey(v));

const MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/png": (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  "image/webp": (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45,
};

/** Checks the declared type against the real bytes and removes JPEG metadata such as EXIF GPS. */
export function image(v: unknown, maxBytes = 500_000): string | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(typeof v === "string" ? v : "");
  if (!m || m[2].length > maxBytes * 1.4) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes.length < 60 || bytes.length > maxBytes || !MAGIC[m[1]](bytes)) return null;
  if (m[1] === "image/jpeg") bytes = stripJpegMetadata(bytes);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return `data:${m[1]};base64,${btoa(bin)}`;
}

export function stripJpegMetadata(b: Uint8Array): Uint8Array {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda) break;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return b;
    // Drop APP1 (EXIF, XMP), APP13 (IPTC) and comments. Keep colour and decoding segments.
    if (![0xe1, 0xed, 0xfe].includes(marker)) keep.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  keep.push(b.subarray(i));
  const out = new Uint8Array(keep.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of keep) { out.set(p, o); o += p.length; }
  return out;
}
