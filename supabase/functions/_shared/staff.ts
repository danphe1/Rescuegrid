import { ApiError, type Ctx } from "./http.ts";
import { db, q, type Row } from "./db.ts";
import { optUuid } from "./validate.ts";

export const DEFAULT_ORG = "00000000-0000-4000-8000-000000000001";
export const ROLES = ["viewer", "dispatcher", "incident_commander", "org_admin", "platform_admin"] as const;
export type Role = typeof ROLES[number];
export const atLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

export interface Staff { id: string; email: string; role: Role; org: Row; orgs: Row[]; platform: boolean; mfa: boolean }

/** The token was already checked by the Auth server, so its payload can be read here. */
function assuranceLevel(token: string): string {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal || "aal1";
  } catch {
    return "aal1";
  }
}

/** Resolves who is calling and for which organization. The role always comes from the database. */
export async function staffFrom(ctx: Ctx): Promise<Staff> {
  const token = /^Bearer (.+)$/.exec(ctx.req.headers.get("authorization") || "")?.[1] || "";
  const { data, error } = token ? await db.auth.getUser(token) : { data: { user: null }, error: null };
  if (error || !data.user) throw new ApiError(401, "session_required", "Coordinator session required");
  const user = data.user;
  let members = await q<Row[]>(db.from("rescue_memberships").select("role,active,org:rescue_organizations(*)").eq("user_id", user.id));
  // Accounts from before memberships existed keep their access to the original organization.
  // A disabled membership is a decision, so it is never replaced by this fallback.
  if (!members.length && ["coordinator", "super_admin"].includes(user.app_metadata?.role)) {
    const top = user.app_metadata.role === "super_admin" || user.app_metadata.admin_level === "super_admin";
    members = [{ role: top ? "platform_admin" : "org_admin", active: true, org: await q<Row>(db.from("rescue_organizations").select("*").eq("id", DEFAULT_ORG).single()) }];
  }
  members = members.filter((m) => m.active);
  const platform = members.some((m) => m.role === "platform_admin");
  members = members.filter((m) => m.org?.active);
  if (!members.length) throw new ApiError(403, "no_access", "This account has no access to Rescue Command");
  const mfa = assuranceLevel(token) === "aal2";
  if (Deno.env.get("REQUIRE_MFA") === "true" && !mfa) throw new ApiError(403, "mfa_required", "Confirm your authenticator code to continue");

  const orgs = platform ? await q<Row[]>(db.from("rescue_organizations").select("*").eq("active", true).order("name")) : members.map((m) => m.org);
  const wanted = optUuid(ctx.body.org_id, "org_id");
  const org = wanted ? orgs.find((o) => o.id === wanted) : members[0].org;
  if (!org) throw new ApiError(403, "wrong_organization", "You have no access to this organization");
  const role: Role = platform ? "platform_admin" : members.find((m) => m.org.id === org.id)!.role;
  return { id: user.id, email: user.email || "", role, org, orgs, platform, mfa };
}

export function need(staff: Staff, role: Role) {
  if (!atLeast(staff.role, role)) throw new ApiError(403, "forbidden", `This needs the ${role.replace("_", " ")} role`);
}
