# Project status

23 December 2026. `VERIFIED_PASS` means that a test ran and passed, see `TEST_REPORT.md`. It never means tested on a real phone.

| Feature | Path | State | Evidence | Next step |
| --- | --- | --- | --- | --- |
| One repository with all histories | whole tree | VERIFIED_PASS | Scan, CI | Review and merge |
| Overwritten branches in the old repositories | | FAIL | Audit | Owner secures GitHub, then restore |
| Registration, approval, hold, revoke | `web/src/field`, `rescue-registration-api` | VERIFIED_PASS | Server, browser, staging | |
| Reset of a forgotten rescuer code | Command removes the old registration | PARTIAL | Server test | SMS or email code later |
| Installable web app, Responder and Command | `Install.tsx`, `install.ts`, `*.webmanifest` | VERIFIED_PASS | Chrome's own install check, browser tests | Install on a real Android phone and iPhone |
| Screen stays on during a mission | `useField.ts` | IMPLEMENTED_UNTESTED | Browser test with a stand-in for the phone's function | Real phone, battery use |
| Mission steps | `rescue_apply_event` | VERIFIED_PASS | Server, browser, staging | |
| Position to map, stale and lost marks | `rescue_ingest_locations`, `CommandMap.tsx` | VERIFIED_PASS | Server, browser, staging | Real phone |
| Tracking with the screen off | `mobile/android` | FAIL | Written, but the app does not build in CI yet | Fix the build, then a real phone |
| Offline queue | `web/src/field/sync.ts` | VERIFIED_PASS | Unit, browser | |
| SOS with acknowledge, resolve, escalation | `rescue_sos_transition` | VERIFIED_PASS | Server, browser, staging | Real phone |
| Messages, team alerts, acknowledgement | `rescue-command-api` | VERIFIED_PASS | Server, browser | |
| Push alerts | `_shared/push.ts`, `sw.js` | IMPLEMENTED_UNTESTED | Subscription and queue tested, delivery not | Real phone |
| SAFE reminders | `rescue-scheduler` | IMPLEMENTED_UNTESTED | Queue tested, runs each minute on staging | Real phone |
| Incidents, sharing between organizations | `rescue-command-api` | VERIFIED_PASS | Server, browser | |
| Vehicles and equipment | `upsert_asset` | PARTIAL | Server test | Usage report |
| Teams, districts, leaders | `rescue-command-api` | VERIFIED_PASS | Server | |
| Roles, members, audit log | `_shared/staff.ts` | VERIFIED_PASS | Server | |
| MFA | `Login.tsx`, `REQUIRE_MFA` | VERIFIED_PASS | Browser | Switch on at release |
| Invitation and recovery emails | `Login.tsx`, `invite_member` | IMPLEMENTED_UNTESTED | | Email service |
| CSV exports | `export` | VERIFIED_PASS | Server, browser | |
| PDF reports | | MISSING | | P1 |
| Private photo storage | | MISSING | Photos are in the database | P1 |
| Retention periods | | MISSING | | Owner decides |
| Map groups for many markers | `CommandMap.tsx` | MISSING | | P2 |
| Push-to-talk | `mobile/android` | UNKNOWN | Not changed | Zello account |
| Play Store wrapper | `mobile/android-play-wrapper` | IMPLEMENTED_UNTESTED | CI build | Address check file and signing key |
| iOS | | MISSING | Installable web app instead, see `MASTER_PLAN.md` | Owner decides |
| Production release | | MISSING | Steps in `RUNBOOK.md` | Owner's approval |

Owner of every open row: the project owner, unless the plan names someone else.
