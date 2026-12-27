# Test report

23 December 2026. Commit `2dc7ae5` for the web app and `138de4c` for the server, unless a row says otherwise. All data was made up. Logs of the CI rows are in the "Checks" tab of pull request 1.

| Test | Command | Result |
| --- | --- | --- |
| Malware and secret scan | `scripts/scan-tree.sh` | Pass, exit 0. The same script fails on both infected copies, as it should. |
| Install and known weaknesses | `npm ci --ignore-scripts`, `npm audit` | Pass, 0 findings |
| Type check, lint, build | `npm run typecheck`, `lint`, `build` | Pass |
| Unit tests | `npm test` | 15 of 15 |
| Server type check | `deno check` | Pass |
| Server tests on Postgres 17 | `scripts/stack/test.sh` | 45 of 45 |
| Browser tests | `npm run e2e` | 16 of 16 in one run |
| Load check, local | `scripts/stack/load.sh` | 300 phones for 30 seconds: 2,999 positions sent, 2,999 stored, 0 errors. Position upload: 95% within 42 ms. Command view: 95% within 311 ms. This says nothing about the capacity of Supabase. |
| Upgrade, backup, restore, rollback | `scripts/stack/migration_test.sh` | 9 of 9, on a copy of the live structure |
| Staging server | action `smoke` of `staging-ops` | 25 of 25 |
| Staging website | workflow "Staging check" | 6 of 6: both apps reach the server and can be installed, Responder opens offline, a map tile loads, security headers |
| Upload package for normal web hosting | `scripts/build-upload.sh`, Apache 2.4, workflow "Staging check" | 6 of 6 against the staging server, 27 December 2026. Not yet uploaded to a real host. |
| Play Store wrapper | CI job "android" | Builds, unsigned |
| Native Android app | CI job "android" | Unit tests, lint and staging build pass at commit `3d0478d`. Not run on a phone. |

## What the browser tests cover
Registration and approval; a mission from assignment to end with positions on the map; an SOS without a connection that survives a restart and arrives once; a failing server that never looks like success; a slow photo that does not hold back an SOS; an SOS button let go too early; an alert to one team with its acknowledgement; the hand-over from the previous Responder page; roles and CSV export; sign-out; MFA setup; Chrome's own check that both apps can be installed; the install button and the iPhone steps; the screen that stays on only during a mission; all pages at 390, 430, 768, 1024 and 1440 pixels.

## Faults that testing found, now fixed
1. **Positions were not stored on Supabase.** It refuses an update without a WHERE clause, a local Postgres does not. Found on staging. `tests/api/sql_test.ts` now checks for it.
2. **A mission start could disappear from the screen** and stop tracking when the connection dropped right after the server took it. Found by a browser test.

## Not tested: BLOCKED
| Test | What it needs |
| --- | --- |
| Installing on a real phone, and any app there: GPS with the screen off, lost signal, battery saver, restart | A person with an Android phone |
| A push alert arriving on a locked phone | The same |
| iPhone | An iPhone |
| Push-to-talk | A Zello account |
| Signed Play Store build | The signing key of the owner |
| Invitation and password recovery emails | An email service for the project |
| Upgrade of the real live database | Approval, and a backup first |
| Load on Supabase itself | A plan and a time agreed with the owner |
| Nepali text | A native speaker |
