// Local stand-in for the Supabase gateway: one port for Auth, REST and every Edge Function.
// For tests only. It is not deployed.
const handlers = new Map<string, (r: Request) => Response | Promise<Response>>();
const realServe = Deno.serve;
const dir = new URL("../../supabase/functions/", import.meta.url);
for (const name of Deno.args) {
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (h: (r: Request) => Response) => void handlers.set(name, h);
  await import(new URL(`${name}/index.ts`, dir).href);
}
const UPSTREAM: Record<string, string> = { "/auth/v1": Deno.env.get("AUTH_URL")!, "/rest/v1": Deno.env.get("REST_URL")! };
// Tests switch this to see how clients behave when the server fails.
let outage = "";
realServe({ port: Number(Deno.env.get("PORT") || 54321), hostname: "127.0.0.1", onListen: () => console.log("gateway ready") }, async (req) => {
  const url = new URL(req.url);
  if (url.pathname === "/__outage") {
    outage = url.searchParams.get("mode") || "";
    return new Response(outage || "off");
  }
  if (outage && url.pathname.startsWith("/functions/")) return new Response("upstream failure", { status: 503, headers: { "access-control-allow-origin": "*" } });
  const fn = /^\/functions\/v1\/([\w-]+)/.exec(url.pathname)?.[1];
  if (fn) return handlers.get(fn)?.(req) ?? new Response("no such function", { status: 404 });
  for (const [prefix, target] of Object.entries(UPSTREAM)) {
    if (url.pathname.startsWith(prefix)) {
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      const headers = new Headers(req.headers);
      headers.delete("host");
      const r = await fetch(target + url.pathname.slice(prefix.length) + url.search, { method: req.method, headers, body: req.body });
      const out = new Headers(r.headers);
      if (prefix === "/auth/v1") for (const [k, v] of Object.entries(cors)) out.set(k, v);
      return new Response(r.body, { status: r.status, headers: out });
    }
  }
  return new Response("not found", { status: 404 });
});
