-- Reverts 20261223000100. Export the new tables first: this deletes data that
-- was written after the migration. Row level security stays enabled on purpose.
begin;
drop function if exists public.rescue_ingest_locations(uuid, jsonb);
drop function if exists public.rescue_apply_event(uuid, text, text, timestamptz, text, double precision, double precision, double precision, integer);
drop function if exists public.rescue_sos_transition(uuid, uuid, text, text);
drop function if exists public.rescue_rate_hit(text, integer);
drop table if exists public.rescue_audit_log, public.rescue_push_queue, public.rescue_push_endpoints,
  public.rescue_rate_limits, public.rescue_client_events, public.rescue_case_reports;
drop function if exists public.rescue_block_mutation();
drop index if exists public.rescue_locations_event_conflict_uidx, public.rescue_locations_received_idx,
  public.rescue_sos_device_open_idx, public.rescue_messages_device_client_event_uidx, public.rescue_mission_photos_device_client_event_uidx;
alter table public.rescue_messages drop column if exists client_event_id;
alter table public.rescue_mission_photos drop column if exists client_event_id;
alter table public.rescue_sos_events drop column if exists verified, drop column if exists resolution_note;
alter table public.rescue_assignments drop column if exists incident_ref;
alter table public.rescue_assets drop column if exists org_id;
drop table if exists public.rescue_incident_access, public.rescue_incidents, public.rescue_memberships;
alter table public.rescue_teams drop column if exists org_id, drop column if exists archived_at, drop column if exists join_code_expires_at;
drop table if exists public.rescue_organizations;
create trigger rescue_messages_push_after_insert after insert on public.rescue_messages
  for each row execute function public.notify_rescuer_push();
-- The live Command page before this migration read some tables directly, so signed-in access comes back.
-- Row level security still limits it to coordinators. Public (anon) access is not restored.
grant select, update, delete on public.rescue_devices to authenticated;
grant select on public.rescue_locations to authenticated;
grant select, insert, update, delete on public.rescue_teams, public.rescue_messages, public.rescue_mission_photos,
  public.rescue_mission_reports, public.rescue_activity_events, public.rescue_device_audit, public.rescue_team_audit to authenticated;
commit;
