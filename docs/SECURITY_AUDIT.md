# Security audit

State of 23 December 2026. This repository is public, so findings about the running production system are in a separate report for the owner.

## 1. Malware in the repositories: critical, open until the owner acts
Between 5 November and 12 December 2026, 13 branches in the three RescueGrid repositories were overwritten through the owner's GitHub account. The old commit dates were kept, so the history looks normal.

**Do not open those copies in an editor and do not run npm, Gradle or Deno in them.** The hidden code starts from:
- `.vscode/tasks.json`, which runs a JavaScript file named `fa-solid-700.ttf`
- files named `init` and `android/service`, and a `startApi` task in `android/build.gradle.kts`
- `node init` in `package.json`, and the last line of `eslint.config.js`
- code pushed far to the right behind spaces in two Edge Functions

This branch was built from the last clean commits. `scripts/scan-tree.sh` looks for these signs, finds them in the infected copies, and runs in CI before any project code. It knows this malware only.

Still to do by the owner: end all GitHub sessions, remove unknown tokens, keys and apps, turn on two-factor sign-in, and check or wipe every computer that opened the code. After that: restore the branches, and protect `main` against force pushes.

## 2. Controls in this release
| Area | Control | Evidence |
| --- | --- | --- |
| Table access | Row security on every table, no rights for the public or signed-in roles | Server tests, checked again on staging |
| Other organizations | Every action resolves the organization from the database | Server test that tries each action across organizations |
| Roles | Five staff roles, checked on the server for each action | Server test per role |
| MFA | Authenticator app, enforced for all staff with `REQUIRE_MFA=true` | Browser test for the setup |
| Rescuer code | PBKDF2 with 210,000 rounds and a server-side pepper; old hashes are upgraded at sign-in; 8 tries in 15 minutes | Server tests |
| Phone session | 256-bit random token, stored as a hash; revoke and sign-out end it at once | Server and browser tests |
| Records on the phone | AES-GCM: a key that cannot be exported in the browser, the Android Keystore in the native app | Browser test; native part compiled only |
| Repeats | One stored result per event id | Server test with 20 copies at once |
| Input | Body limits, field checks, image type from the real bytes, location data removed from JPEG | Server tests |
| Exports | Spreadsheet formulas made harmless, each export logged | Server test |
| Audit log | Rows cannot be changed or deleted, also not by the server role | Server test |
| Push | Only known browser push services, no names or places in the text | Server test |
| Browser | Strict CSP, no framing, HSTS, CORS for one address | Staging check |
| Supply chain | Lockfiles, install scripts off, pinned actions, read-only CI token, SBOM in `docs/sbom-web.cdx.json` | CI, `npm audit`: 0 findings |

## 3. Remaining risks
| Risk | Severity | Next step |
| --- | --- | --- |
| A rescuer signs in with phone and code only | Medium | Codes have at least 6 characters and tries are limited. SMS codes need a paid provider. |
| MFA is off until each coordinator has set it up | High | Turn it on at release |
| Photos are stored in the database, not in private storage | Medium | P1 |
| No retention periods yet | Medium | Owner decides, P1 |
| No alert on unusual exports or failed sign-ins | Medium | They are logged, P1 |
| Leaked-password check of Supabase is off | Low | Needs a paid plan |
| No outside penetration test and no static analysis tool yet | Medium | Before wide use |
| A false position can be sent by a changed phone | Low | Accepted. A rescue request is never blocked for it. |
| Nepali legal rules for this data were not reviewed | Unknown | Owner |

No system can be promised to be free of holes.
