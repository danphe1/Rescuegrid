# API and data dictionary

All functions take `POST` with a JSON object and answer JSON. An error looks like `{ "ok": false, "error": "text for a person", "code": "for_the_program", "correlation_id": "..." }`.

Common codes: `device_token_required` and `session_required` (401), `not_approved`, `forbidden`, `mfa_required`, `wrong_organization` (403), `not_found` (404), `invalid_field` (400), `rate_limited` (429, with `Retry-After`), `server_error` (500).

## rescue-tracker-api, header `x-device-token`
| Action | Purpose |
| --- | --- |
| `login`, `register`, `logout` | Session of one phone. A sign-in ends the session on the older phone. |
| `status` | Everything the Responder home screen shows |
| `en_route`, `start`, `safe`, `returning`, `end` | Mission steps |
| `sos` | Raises an SOS. Also open to rescuers who wait for approval. |
| `location` | Up to 3,000 points: `recorded_at`, `latitude`, `longitude`, `accuracy`, `battery`, `client_event_id` |
| `checkin`, `note`, `report`, `case_report`, `mission_photo` | Field records |
| `send_message`, `read_message`, `ack_message` | Messages with Command |
| `profile` | Changes to the own profile. A new phone number or code needs the current code. |

Other functions with the device token: `rescue-push-subscribe`, `rescue-safety-checkin`, `rescue-tracking-consent-api`, `rescue-deployment-api`, `rescue-team-leader-roster`, `rescue-account-delete`. `rescue-registration-api` takes a new registration. `rescue-scheduler` needs the header `x-scheduler-secret`.

## rescue-command-api, header `Authorization: Bearer <session>`
Optional `org_id` picks the organization. Each role includes the ones before it.

| Role | Actions |
| --- | --- |
| `viewer` | `whoami`, `snapshot`, `photos`, `activity`, `gps_track`, `case_reports` |
| `dispatcher` | `profile`, `photo`, `send_message`, `broadcast_message`, `cancel_message`, `ack_sos`, `set_operational_status`, `upsert_assignment`, `close_assignment`, `create_case_report`, `update_case_report`, `upsert_asset` |
| `incident_commander` | `resolve_sos`, `end_inactive_missions`, `create_incident`, `update_incident`, `export` |
| `org_admin` | `set_approval`, `delete_profile`, `create_team`, `create_team_auto`, `rename_team`, `archive_team`, `move_team`, `set_leader`, `rotate_team_code`, `disable_team_code`, `share_incident`, `audit_log`, `update_organization`, `members`, `invite_member`, `set_member` |
| `platform_admin` | `create_organization`, and all organizations |

`export` kinds: `rescuers`, `missions`, `gps`, `sos`, `case_reports`, `mission_reports`. All are CSV.

## Tables
| Table | One row is |
| --- | --- |
| `rescue_organizations`, `rescue_memberships` | an organization; a staff member's role in it |
| `rescue_teams` | a team with its hashed join code |
| `rescue_devices` | a rescuer with their phone, profile, latest position and current status |
| `rescue_missions` | one mission of one rescuer |
| `rescue_locations` | one position. Unique per rescuer and `client_event_id`. |
| `rescue_sos_events` | one SOS: `raised`, `acknowledged`, `resolved` |
| `rescue_incidents`, `rescue_incident_access` | an incident; its sharing with another organization |
| `rescue_assignments`, `rescue_assets` | a task for a rescuer; a vehicle or other equipment |
| `rescue_messages` | a message to or from one rescuer, with sent, delivered, read and acknowledged times |
| `rescue_checkins`, `rescue_case_reports`, `rescue_mission_reports`, `rescue_mission_photos` | field records |
| `rescue_activity_events` | the timeline of a rescuer |
| `rescue_client_events` | the stored answer to a phone event, for repeats. Kept 90 days. |
| `rescue_push_endpoints`, `rescue_push_queue` | a browser that may get alerts; an alert to send |
| `rescue_rate_limits` | request counters. Kept 2 days. |
| `rescue_audit_log` | who did what. Nobody can change or delete a row, not even the server role. |
