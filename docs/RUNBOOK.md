# Runbook

## Staging
Staging is a separate Supabase project (`rnfenybrgqhtsxnpouzw`) and a separate Vercel project (`rescuegrid-staging`). Use made-up data only.

- Its functions import this repository at one full commit SHA, so a later push cannot change them. `supabase/staging/env.ts` derives the staging secrets inside the project.
- To update: push, deploy each function again with the new SHA, deploy the Vercel project from the same SHA, then run the `smoke` action of `staging-ops` and the "Staging check" workflow.

## Web app on normal web hosting
`scripts/build-upload.sh` makes a ZIP for cPanel, WHM or Hostinger. Only the web pages move there, the server stays on Supabase. Extract it into the document root of a domain or subdomain of its own, not into a folder of another site, and switch on HTTPS. In production, add the address to `ALLOWED_ORIGINS`. `scripts/serve-upload.sh` tries the ZIP on Apache.

## Release to production
Needs the owner's approval of the exact commit. Do it at a quiet time, with no mission or SOS open.

1. **Secure the GitHub account** and merge the reviewed pull request. Deploy only from a full commit SHA whose tree scan passed.
2. **Back up.** The free Supabase plan makes no backups. Run `pg_dump -Fc` against the direct connection, store it encrypted outside Supabase, and restore it into an empty database to prove that it works.
3. **Save the old functions.** Download every live function and note its version, and note the current Vercel deployment.
4. **Set the secrets** listed in `supabase/.env.example` in the dashboard. Without `PIN_PEPPER` set first, codes are stored without it. Never change it later.
5. **Mark the baseline as present:** `supabase migration repair --status applied 20260901100000`.
6. **Remove the old cron job** `rescue-safety-dispatch-15m`, or phones get two reminders.
7. **Apply** `20261223000100_tenancy_and_reliability.sql`. It only adds.
8. **Deploy the functions** in `supabase/functions` with JWT verification off. They check the caller themselves. The old Responder page keeps working with them.
9. **Schedule** `rescue-scheduler` once a minute with the header `x-scheduler-secret`.
10. **Give each coordinator a role** in `rescue_memberships`. Older coordinator accounts keep access to the original organization until then.
11. **Deploy the web app** to the existing Vercel project, so that all addresses stay the same.
12. **Check** sign-in, one test rescuer from registration to SOS and back, and the first real positions. Then close forgotten missions in Command with "End forgotten missions".
13. When every coordinator has set up an authenticator, set `REQUIRE_MFA=true`.

## Roll back
1. Point Vercel back to the noted deployment.
2. Deploy the saved functions again.
3. Only if the database itself is the problem: run `supabase/rollback/20261223000100_down.sql`. It removes what the release added and keeps rescuers, positions, messages and missions. Records that exist only in the new tables, such as incidents, are lost, so export them first.
4. Restore the backup only if data was damaged. Everything after the backup is then lost.

`scripts/stack/migration_test.sh` runs the upgrade, a backup and restore, and the rollback on a copy of the live structure.

## When something goes wrong
| Sign | First step |
| --- | --- |
| Command shows no new positions | Check the last seen time of several rescuers. If all stopped, look at the logs of `rescue-tracker-api`. |
| Phones get no alerts | Look at `rescue_push_queue`: `last_error` says why. Phones still show messages while the app is open. |
| The server is down | Phones keep records and send them later. Coordinate by phone or radio. |
| A phone is lost or stolen | Command, rescuer details, Revoke. Its session ends at once. |
| A coordinator account may be stolen | Settings, Members, disable it. Then read the audit log. |
| A secret leaked | Replace it in the dashboard and deploy again. Never replace `PIN_PEPPER` without a plan to reset all codes. |

RescueGrid never replaces a call: Police 100, Ambulance 102.
