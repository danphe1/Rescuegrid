// Staging only. Import this first in each function that is deployed to the staging project.
// It derives the secrets from the project's own service key, so nobody has to enter or see one.
// Production uses real secrets, set in the dashboard as supabase/.env.example lists.
import { createECDH, createHmac } from "node:crypto";

export const STAGING_REF = "rnfenybrgqhtsxnpouzw";
const get = Deno.env.get.bind(Deno.env);
if (!(get("SUPABASE_URL") || "").includes(STAGING_REF)) throw new Error("This file is for the staging project only");

const derive = (name: string) => createHmac("sha256", get("SUPABASE_SERVICE_ROLE_KEY")!).update(`rescuegrid-staging:${name}`).digest();
const vapid = createECDH("prime256v1");
vapid.setPrivateKey(derive("vapid"));
const APP = "https://rescuegrid-staging.vercel.app";
export const staging: Record<string, string> = {
  ALLOWED_ORIGINS: "*", // Lets the upload package be tried on any web address. Production lists exact addresses.
  INVITE_REDIRECT_URL: `${APP}/command`,
  PIN_PEPPER: derive("pepper").toString("hex"),
  SCHEDULER_SECRET: derive("scheduler").toString("hex"),
  VAPID_PUBLIC_KEY: vapid.getPublicKey().toString("base64url"),
  VAPID_PRIVATE_KEY: derive("vapid").toString("base64url"),
  VAPID_SUBJECT: `${APP}/`,
};
Deno.env.get = (name: string) => staging[name] ?? get(name);
