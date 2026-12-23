const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));

const ITERATIONS = 210_000;
async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<string> {
  const pepper = Deno.env.get("PIN_PEPPER") || "";
  const key = await crypto.subtle.importKey("raw", enc.encode(pin + pepper), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256));
}
export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITERATIONS}$${hex(salt)}$${await derive(pin, salt, ITERATIONS)}`;
}
export function safeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}
/** Also accepts the old unsalted SHA-256 hashes, and says when one should be replaced. */
export async function verifyPin(pin: string, stored: string | null): Promise<{ ok: boolean; upgrade: boolean }> {
  if (stored?.startsWith("pbkdf2$")) {
    const [, iterations, salt, hash] = stored.split("$");
    const bytes = Uint8Array.from(salt.match(/../g)!.map((h) => parseInt(h, 16)));
    return { ok: safeEqual(await derive(pin, bytes, Number(iterations)), hash), upgrade: Number(iterations) < ITERATIONS };
  }
  if (!stored) {
    await derive(pin, new Uint8Array(16), ITERATIONS);
    return { ok: false, upgrade: false };
  }
  const ok = safeEqual(await sha256(pin), stored);
  return { ok, upgrade: ok };
}
