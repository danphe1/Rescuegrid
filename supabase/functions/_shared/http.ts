export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const allowed = (Deno.env.get("ALLOWED_ORIGINS") || "").split(",").map((s) => s.trim()).filter(Boolean);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = {
    "access-control-allow-headers": "content-type, x-device-token, authorization, apikey, x-correlation-id",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-max-age": "600",
    vary: "origin",
  };
  // "*" is for staging. No cookies are used, so another site still cannot act for a signed-in person.
  if (origin && (allowed.includes(origin) || allowed.includes("*"))) headers["access-control-allow-origin"] = origin;
  return headers;
}

export interface Ctx {
  req: Request;
  body: Record<string, unknown>;
  correlationId: string;
  ip: string;
}

/** Wraps a handler with CORS, body limits, JSON parsing and safe error output. */
export function serve(maxBytes: number, handler: (ctx: Ctx) => Promise<unknown>) {
  return async (req: Request): Promise<Response> => {
    const given = req.headers.get("x-correlation-id") || "";
    const correlationId = /^[A-Za-z0-9-]{8,64}$/.test(given) ? given : crypto.randomUUID();
    const send = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
      new Response(JSON.stringify(body), {
        status,
        headers: {
          ...corsHeaders(req),
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "x-correlation-id": correlationId,
          ...extra,
        },
      });
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    try {
      if (req.method !== "POST") throw new ApiError(405, "method_not_allowed", "Use POST");
      const body = await readJson(req, maxBytes);
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
      return send(await handler({ req, body, correlationId, ip }));
    } catch (e) {
      if (e instanceof ApiError) {
        const retry = e.status === 429 ? { "retry-after": String(e.extra.retry_after ?? 60) } : undefined;
        return send({ ok: false, error: e.message, code: e.code, correlation_id: correlationId, ...e.extra }, e.status, retry);
      }
      console.error(JSON.stringify({ level: "error", correlationId, message: e instanceof Error ? e.message : JSON.stringify(e) }));
      return send({ ok: false, error: "Server error. Please try again.", code: "server_error", correlation_id: correlationId }, 500);
    }
  };
}

async function readJson(req: Request, maxBytes: number): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length") || 0) > maxBytes) throw new ApiError(413, "too_large", "Request is too large");
  const reader = req.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new ApiError(413, "too_large", "Request is too large");
    }
    chunks.push(value);
  }
  const text = new TextDecoder().decode(await new Blob(chunks as BlobPart[]).arrayBuffer());
  try {
    const parsed = text ? JSON.parse(text) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    return parsed as Record<string, unknown>;
  } catch {
    throw new ApiError(400, "invalid_json", "Request body must be a JSON object");
  }
}
