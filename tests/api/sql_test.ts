import { assertEquals } from "./assert.ts";

// Supabase refuses UPDATE and DELETE without a WHERE clause for calls from the API. The local database does not,
// so staging once lost every position to this while all local tests passed.
Deno.test("every UPDATE and DELETE in the release migration has a WHERE clause", async () => {
  let sql = (await Deno.readTextFile("supabase/migrations/20261223000100_tenancy_and_reliability.sql")).replace(/--.*$/gm, "");
  // A WHERE inside a subquery does not count.
  for (let before = ""; before !== sql;) sql = (before = sql).replace(/\([^()]*\)/g, "");
  const open = sql.split(";").map((s) => s.trim().replace(/^(begin|then|else|loop)\s+/i, "").replace(/^if .*? then\s+/is, "")).filter((s) => /^(update|delete from)\b/i.test(s) && !/\bwhere\b/i.test(s));
  assertEquals(open, []);
});
