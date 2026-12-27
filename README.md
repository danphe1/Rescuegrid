# RescueGrid

GPS tracking, SOS and coordination for rescue teams. The main product is the installable web app; the Android apps are optional. One repository for the server, both web apps, the Android apps and the public pages.

| Folder | What it holds |
| --- | --- |
| `web/` | Responder (`/rescuer`) and Command (`/command`), React and Vite |
| `supabase/` | Database migrations, rollback, Edge Functions, staging setup |
| `mobile/android/` | Native Android app |
| `mobile/android-play-wrapper/` | Play Store wrapper that opens the Responder web app |
| `site/` | Public pages: privacy, support, account deletion |
| `scripts/`, `tests/` | Local backend, server tests, load check, upgrade test, malware scan |
| `docs/` | Plan, status, architecture, API, security, tests, runbook, release notes |

## Run it on your computer
Needs Docker, Node 22 and Deno 2.

```
npm ci --prefix web --ignore-scripts
scripts/stack/up.sh        # throwaway backend with test keys, on 127.0.0.1 only
scripts/stack/test.sh      # server tests
cp web/.env.example web/.env.local   # then set VITE_SUPABASE_URL=http://127.0.0.1:54321
cd web && npm run dev
```

Before you open an older copy of any RescueGrid repository, read the first section of `docs/SECURITY_AUDIT.md`. Some copies hold malware that starts when a folder is opened in an editor.
