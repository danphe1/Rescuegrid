# Architecture

```mermaid
flowchart LR
  subgraph Phones
    R[Responder web app<br/>encrypted queue in IndexedDB]
    N[Native Android app<br/>Room queue, foreground GPS]
    W[Play Store wrapper] --> R
  end
  C[Command web app]
  R -- device token --> F
  N -- device token --> F
  C -- Supabase Auth session --> F
  C -- sign in, MFA --> A[Supabase Auth]
  subgraph Server
    F[Edge Functions<br/>check caller, role, organization] -- service role --> D[(Postgres<br/>row security on, no public rights)]
    S[Scheduler function] --> D
  end
  T[Cron, once a minute] -- secret header --> S
  S -- Web Push --> P[Browser push services] --> R
```

## Rules the design follows
1. **Browsers and phones never touch a table.** All tables deny the public and signed-in roles. Edge Functions check the caller first and then use the service role.
2. **The role and organization come from the database**, never from the request.
3. **Every write from a phone carries a `client_event_id`.** Sending it again changes nothing.
4. **Mission, SOS and status changes are one database transaction each** (`rescue_apply_event`, `rescue_sos_transition`).
5. **A phone shows what the server confirmed.** Saved on phone, received, seen by Command and resolved are separate states.
6. **SOS does not wait.** It has its own lock, is never rate limited, and also works while a rescuer waits for approval. Command then sees it as unverified.
7. **An old position is never shown as live.** Command marks a position as stale and then as lost, and a late point never replaces a newer one.

## Position, from phone to map
Capture on the phone, local queue, `rescue-tracker-api` (`location`), checks, `rescue_ingest_locations` (assigns each point to the mission that ran at capture time), trigger updates the latest position on `rescue_devices`, Command reads `snapshot` every 20 seconds, or every 10 seconds while something is urgent. Polling replaces Realtime on purpose: after a break, the next answer is complete, so there is no gap to repair.

## Organizations
`rescue_organizations` own teams. Teams own rescuers. A member of staff has a role in each organization through `rescue_memberships`. An incident can be shared with another organization through `rescue_incident_access`. That organization then sees positions and status, not addresses, contacts or photos.

## Moving away from Supabase later
The database is plain Postgres. The functions use the Deno runtime, supabase-js for PostgREST calls, and the Auth API. The local stack in `scripts/stack` runs exactly that without Supabase hosting: Postgres, PostgREST, the open-source Auth server and Deno. A server with root access and Docker, such as a VPS with WHM, can run the same four parts. Shared web hosting cannot. The web app takes other addresses through `VITE_FUNCTIONS_URL` and `VITE_AUTH_URL`.
