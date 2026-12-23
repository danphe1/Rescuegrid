-- Additive only: no table, column or row is dropped.
-- Rollback: supabase/rollback/20261223000100_down.sql

-- 1. Organizations, memberships, incidents -------------------------------------
create table public.rescue_organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  active boolean not null default true,
  safe_interval_minutes integer not null default 480 check (safe_interval_minutes between 15 and 2880),
  safe_grace_minutes integer not null default 30 check (safe_grace_minutes between 0 and 720),
  -- When true, a valid team code approves a new rescuer at once. New organizations start with manual approval.
  auto_approve boolean not null default false,
  created_at timestamptz not null default now()
);
-- Nepal Scouts keeps the way it works today: a valid team code approves the rescuer.
insert into public.rescue_organizations(id, name, slug, auto_approve)
values ('00000000-0000-4000-8000-000000000001', 'Nepal Scouts', 'nepal-scouts', true);

create table public.rescue_memberships (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email text,
  org_id uuid not null references public.rescue_organizations(id),
  role text not null check (role in ('platform_admin','org_admin','incident_commander','dispatcher','viewer')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  unique (user_id, org_id)
);

alter table public.rescue_teams
  add column org_id uuid not null default '00000000-0000-4000-8000-000000000001' references public.rescue_organizations(id),
  add column archived_at timestamptz,
  add column join_code_expires_at timestamptz;
create index rescue_teams_org_idx on public.rescue_teams(org_id);

create table public.rescue_incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.rescue_organizations(id),
  name text not null check (length(name) between 2 and 200),
  severity text not null default 'moderate' check (severity in ('low','moderate','high','critical')),
  status text not null default 'open' check (status in ('open','contained','closed')),
  district text,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  description text,
  opened_by uuid,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index rescue_incidents_org_idx on public.rescue_incidents(org_id, status);

create table public.rescue_incident_access (
  incident_id uuid not null references public.rescue_incidents(id) on delete cascade,
  org_id uuid not null references public.rescue_organizations(id),
  level text not null default 'view' check (level in ('view','operate')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (incident_id, org_id)
);

-- rescue_assignments.incident_id stays free text for existing rows.
alter table public.rescue_assignments add column incident_ref uuid references public.rescue_incidents(id);
create index rescue_assignments_incident_idx on public.rescue_assignments(incident_ref) where incident_ref is not null;
alter table public.rescue_assets add column org_id uuid not null default '00000000-0000-4000-8000-000000000001' references public.rescue_organizations(id);

-- 2. Rescue / missing / found / relief reports ---------------------------------
create table public.rescue_case_reports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.rescue_organizations(id),
  incident_ref uuid references public.rescue_incidents(id),
  device_id uuid references public.rescue_devices(id),
  report_type text not null check (report_type in ('rescue','missing','found','relief')),
  status text not null default 'new' check (status in ('new','reviewing','assigned','resolved','closed')),
  person_name text, person_age integer check (person_age between 0 and 130), people_count integer check (people_count between 0 and 100000),
  description text not null, contact_phone text, place text,
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  assigned_device_id uuid references public.rescue_devices(id),
  client_event_id text,
  captured_at timestamptz not null default now(),
  received_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (device_id, client_event_id)
);
create index rescue_case_reports_org_idx on public.rescue_case_reports(org_id, status, received_at desc);

-- 3. Idempotency, rate limits, push, audit --------------------------------------
create table public.rescue_client_events (
  device_id uuid not null references public.rescue_devices(id) on delete cascade,
  client_event_id text not null,
  action text not null,
  result jsonb,
  received_at timestamptz not null default now(),
  primary key (device_id, client_event_id)
);
create index rescue_client_events_received_idx on public.rescue_client_events(received_at);

create table public.rescue_rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  primary key (bucket, window_start)
);

create table public.rescue_push_endpoints (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.rescue_devices(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_error text,
  failures integer not null default 0,
  disabled_at timestamptz
);
create index rescue_push_endpoints_device_idx on public.rescue_push_endpoints(device_id) where disabled_at is null;

create table public.rescue_push_queue (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.rescue_devices(id) on delete cascade,
  message_id uuid references public.rescue_messages(id) on delete cascade,
  kind text not null,
  dedupe_key text unique,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  accepted_at timestamptz,
  failed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index rescue_push_queue_due_idx on public.rescue_push_queue(next_attempt_at) where accepted_at is null and failed_at is null;

create table public.rescue_audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  org_id uuid,
  actor_type text not null check (actor_type in ('user','device','system')),
  actor_id uuid,
  action text not null,
  target_type text,
  target_id text,
  outcome text not null default 'ok',
  correlation_id text,
  details jsonb not null default '{}'::jsonb
);
create index rescue_audit_log_org_idx on public.rescue_audit_log(org_id, at desc);

create or replace function public.rescue_block_mutation() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'append-only table: % is not allowed on %', tg_op, tg_table_name using errcode = '42501';
end $$;
create trigger rescue_audit_log_append_only before update or delete on public.rescue_audit_log
  for each row execute function public.rescue_block_mutation();
create trigger rescue_audit_log_no_truncate before truncate on public.rescue_audit_log
  for each statement execute function public.rescue_block_mutation();

-- 4. SOS and messages -----------------------------------------------------------
alter table public.rescue_sos_events
  add column verified boolean not null default true,
  add column resolution_note text;
create index rescue_sos_device_open_idx on public.rescue_sos_events(device_id) where status <> 'resolved';
alter table public.rescue_messages add column client_event_id text;
create unique index rescue_messages_device_client_event_uidx
  on public.rescue_messages(device_id, client_event_id) where client_event_id is not null;
alter table public.rescue_mission_photos add column client_event_id text;
create unique index rescue_mission_photos_device_client_event_uidx
  on public.rescue_mission_photos(device_id, client_event_id) where client_event_id is not null;

-- A plain unique index is needed so that ON CONFLICT can use these columns.
create unique index rescue_locations_event_conflict_uidx on public.rescue_locations(device_id, client_event_id);
create index rescue_locations_received_idx on public.rescue_locations(received_at);

-- 5. Location ingest --------------------------------------------------------------
-- Accepts a whole offline backlog. Reports what was stored, repeated and refused.
create or replace function public.rescue_ingest_locations(p_device uuid, p_points jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_total integer := coalesce(jsonb_array_length(p_points), 0);
  v_valid integer; v_matched integer; v_stored integer;
  v_active uuid; v_sos boolean;
begin
  select active_mission_id into v_active from public.rescue_devices where id = p_device for update;
  select exists(select 1 from public.rescue_sos_events where device_id = p_device and status <> 'resolved') into v_sos;

  create temp table if not exists _pts (
    recorded_at timestamptz, latitude double precision, longitude double precision, accuracy double precision,
    battery integer, event_type text, note text, offline boolean, client_event_id text, mission_id uuid, allowed boolean
  ) on commit drop;
  truncate pg_temp._pts;

  insert into pg_temp._pts
  select least(r.ts, now()),
         (p->>'latitude')::double precision, (p->>'longitude')::double precision,
         case when nullif(p->>'accuracy','')::double precision >= 0 then (p->>'accuracy')::double precision end,
         greatest(0, least(100, round(nullif(p->>'battery','')::numeric)::integer)),
         case when p->>'event_type' in ('location','safe','sos','note','mission_start','mission_end','returning')
              then p->>'event_type' else 'location' end,
         nullif(left(p->>'note', 500), ''),
         coalesce((p->>'offline')::boolean, false) or r.ts < now() - interval '2 minutes',
         coalesce(nullif(left(p->>'client_event_id', 100), ''),
                  'auto-' || md5(concat_ws('|', p->>'recorded_at', p->>'latitude', p->>'longitude', p->>'event_type'))),
         null, false
  from jsonb_array_elements(p_points) p
  cross join lateral (select coalesce(nullif(p->>'recorded_at','')::timestamptz, now()) ts) r
  where jsonb_typeof(p->'latitude') = 'number' and jsonb_typeof(p->'longitude') = 'number'
    and (p->>'latitude')::double precision between -90 and 90
    and (p->>'longitude')::double precision between -180 and 180
    and not ((p->>'latitude')::double precision = 0 and (p->>'longitude')::double precision = 0);
  get diagnostics v_valid = row_count;

  -- A point belongs to the mission that was running when it was captured.
  -- Supabase refuses an UPDATE without WHERE, so these name a condition that is always true.
  update pg_temp._pts t set mission_id = coalesce(
      (select m.id from public.rescue_missions m
        where m.device_id = p_device and t.recorded_at >= m.started_at - interval '5 minutes'
          and t.recorded_at <= coalesce(m.ended_at, 'infinity') + interval '5 minutes'
        order by m.started_at desc limit 1), v_active)
    where t.recorded_at is not null;
  update pg_temp._pts set allowed = mission_id is not null or v_sos where recorded_at is not null;
  select count(*) into v_matched from pg_temp._pts where allowed;

  insert into public.rescue_locations(device_id, mission_id, recorded_at, latitude, longitude, accuracy, battery,
                                      event_type, note, uploaded_from_offline, client_event_id)
  select p_device, mission_id, recorded_at, latitude, longitude, accuracy, battery, event_type, note, offline, client_event_id
  from pg_temp._pts where allowed order by recorded_at
  on conflict (device_id, client_event_id) do nothing;
  get diagnostics v_stored = row_count;

  update public.rescue_devices set last_seen_at = now(), last_internet_at = now() where id = p_device;
  return jsonb_build_object('received', v_total, 'stored', v_stored, 'duplicates', v_matched - v_stored,
                            'invalid', v_total - v_valid, 'outside_mission', v_valid - v_matched);
end $$;

-- 6. Mission, safety and SOS transitions --------------------------------------------
create or replace function public.rescue_apply_event(
  p_device uuid, p_event text, p_client_event_id text, p_captured_at timestamptz,
  p_note text default null, p_lat double precision default null, p_long double precision default null,
  p_accuracy double precision default null, p_battery integer default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  d public.rescue_devices%rowtype; m public.rescue_missions%rowtype;
  v_at timestamptz := least(coalesce(p_captured_at, now()), now());
  v_event_id text := coalesce(nullif(left(p_client_event_id, 100), ''), gen_random_uuid()::text);
  v_prev jsonb; v_result jsonb; v_mission uuid; v_sos uuid; v_open_sos boolean;
  v_lat double precision := p_lat; v_long double precision := p_long; v_acc double precision := p_accuracy;
  v_interval integer; v_outcome text := 'applied';
begin
  if p_event not in ('en_route','start','safe','returning','sos','end') then
    raise exception 'unknown event %', p_event using errcode = '22023';
  end if;
  select * into d from public.rescue_devices where id = p_device for update;
  if not found then raise exception 'unknown device' using errcode = '22023'; end if;

  select result into v_prev from public.rescue_client_events where device_id = p_device and client_event_id = v_event_id;
  if found then return v_prev || '{"duplicate":true}'::jsonb; end if;

  if v_at < now() - interval '30 days' then v_at := now(); end if;
  v_mission := d.active_mission_id;
  if v_mission is not null then select * into m from public.rescue_missions where id = v_mission; end if;
  select o.safe_interval_minutes into v_interval from public.rescue_teams t
    join public.rescue_organizations o on o.id = t.org_id where t.id = d.team_id;
  v_interval := coalesce(v_interval, 480);
  if v_lat is null or v_long is null then v_lat := d.last_lat; v_long := d.last_long; v_acc := d.last_accuracy; end if;

  if p_event = 'sos' then
    select id into v_sos from public.rescue_sos_events
      where device_id = p_device and status <> 'resolved' order by raised_at desc limit 1;
    if v_sos is null then
      insert into public.rescue_sos_events(device_id, mission_id, status, operational_status, latitude, longitude, accuracy,
                                           battery, last_internet_at, raised_at, client_event_id, verified, payload)
      values (p_device, v_mission, 'raised', d.operational_status, v_lat, v_long, v_acc, coalesce(p_battery, d.battery), now(),
              v_at, v_event_id, d.approval_status = 'approved',
              jsonb_strip_nulls(jsonb_build_object('note', left(p_note, 3000), 'position_is_last_known', p_lat is null)))
      returning id into v_sos;
      update public.rescue_devices set sos = true, sos_status = 'raised', safety_status = 'sos', mission_status = 'sos',
        sos_raised_at = v_at, sos_acknowledged_at = null, sos_resolved_at = null where id = p_device;
      if v_mission is not null then update public.rescue_missions set status = 'sos', updated_at = now() where id = v_mission; end if;
    else
      v_outcome := 'already_open';
    end if;

  elsif v_mission is not null and v_at < m.started_at and p_event in ('en_route','start','returning','end') then
    v_outcome := 'stale';

  elsif p_event = 'en_route' then
    if v_mission is not null then v_outcome := 'stale';
    else
      update public.rescue_devices set operational_status = 'en_route' where id = p_device;
      update public.rescue_assignments set status = 'accepted', accepted_at = coalesce(accepted_at, v_at), updated_at = now()
        where device_id = p_device and status = 'assigned';
    end if;

  elsif p_event = 'start' then
    if v_mission is not null then
      if d.operational_status = 'returning' then
        update public.rescue_devices set operational_status = 'on_mission',
          mission_status = case when sos then 'sos' else 'active' end where id = p_device;
        update public.rescue_missions set status = case when d.sos then 'sos' else 'active' end, updated_at = now() where id = v_mission;
      else v_outcome := 'already_active'; end if;
    elsif exists (select 1 from public.rescue_missions where device_id = p_device and ended_at > v_at) then
      v_outcome := 'stale';
    else
      insert into public.rescue_missions(device_id, started_at, status) values (p_device, v_at, 'active') returning id into v_mission;
      update public.rescue_devices set active_mission_id = v_mission, operational_status = 'on_mission',
        mission_status = case when sos then 'sos' else 'active' end, mission_started_at = v_at, mission_ended_at = null,
        safety_status = case when sos then 'sos' else 'safe_confirmed' end,
        safe_due_at = v_at + make_interval(mins => v_interval) where id = p_device;
      update public.rescue_assignments set status = 'active', accepted_at = coalesce(accepted_at, v_at), updated_at = now()
        where device_id = p_device and status in ('assigned','accepted');
    end if;

  elsif p_event = 'safe' then
    -- SAFE renews the check-in timer. It never closes an open SOS: only Command does that.
    if d.last_safe_at is not null and v_at <= d.last_safe_at then v_outcome := 'stale';
    else
      update public.rescue_devices set last_safe_at = v_at,
        safe_due_at = case when active_mission_id is null then safe_due_at else v_at + make_interval(mins => v_interval) end,
        safety_status = case when sos then 'sos' else 'safe_confirmed' end,
        mission_status = case when sos then 'sos' when active_mission_id is not null and operational_status <> 'returning'
                              then 'safe' else mission_status end
      where id = p_device;
      if d.sos then v_outcome := 'sos_still_open'; end if;
    end if;

  elsif p_event = 'returning' then
    if v_mission is null then v_outcome := 'no_active_mission';
    else
      update public.rescue_devices set operational_status = 'returning',
        mission_status = case when sos then 'sos' else 'returning' end where id = p_device;
      update public.rescue_missions set status = case when d.sos then 'sos' else 'returning' end, updated_at = now() where id = v_mission;
    end if;

  elsif p_event = 'end' then
    if v_mission is null then v_outcome := 'no_active_mission';
    else
      update public.rescue_missions set status = 'ended', ended_at = v_at, updated_at = now() where id = v_mission;
      update public.rescue_devices set active_mission_id = null, operational_status = 'off_duty', mission_ended_at = v_at,
        mission_status = case when sos then 'sos' else 'ended' end, safe_due_at = null where id = p_device;
      update public.rescue_assignments set status = 'completed', completed_at = v_at, updated_at = now()
        where device_id = p_device and status in ('assigned','accepted','active');
      if d.sos then v_outcome := 'sos_still_open'; end if;
    end if;
  end if;

  update public.rescue_devices set last_seen_at = now(), last_internet_at = now(), updated_at = now(),
    battery = coalesce(p_battery, battery), last_note = coalesce(nullif(left(p_note, 500), ''), last_note) where id = p_device;

  if v_outcome in ('applied','sos_still_open') then
    insert into public.rescue_activity_events(device_id, mission_id, event_type, message, latitude, longitude, accuracy, metadata)
    values (p_device, v_mission, case p_event when 'start' then 'mission_start' when 'end' then 'mission_end' else p_event end,
      coalesce(nullif(left(p_note, 3000), ''), case p_event when 'start' then 'Mission started' when 'end' then 'Mission ended'
        when 'safe' then 'Rescuer marked safe' when 'sos' then 'SOS activated' when 'returning' then 'Rescuer returning' else 'Rescuer en route' end),
      v_lat, v_long, v_acc, jsonb_build_object('captured_at', v_at, 'client_event_id', v_event_id));
  end if;

  select * into d from public.rescue_devices where id = p_device;
  v_result := jsonb_build_object('event', p_event, 'outcome', v_outcome, 'client_event_id', v_event_id, 'sos_event_id', v_sos,
    'mission_status', d.mission_status, 'operational_status', d.operational_status, 'sos_status', d.sos_status,
    'active_mission_id', d.active_mission_id);
  insert into public.rescue_client_events(device_id, client_event_id, action, result) values (p_device, v_event_id, p_event, v_result);
  return v_result;
end $$;

create or replace function public.rescue_sos_transition(p_sos uuid, p_actor uuid, p_to text, p_note text default null)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare s public.rescue_sos_events%rowtype; d public.rescue_devices%rowtype; v_open boolean;
begin
  select * into s from public.rescue_sos_events where id = p_sos for update;
  if not found then raise exception 'SOS not found' using errcode = '22023'; end if;
  if p_to = 'acknowledged' then
    if s.status <> 'raised' then return jsonb_build_object('changed', false, 'status', s.status); end if;
    update public.rescue_sos_events set status = 'acknowledged', acknowledged_at = now(), acknowledged_by = p_actor, updated_at = now() where id = p_sos;
    update public.rescue_devices set sos_status = 'acknowledged', sos_acknowledged_at = now(), updated_at = now() where id = s.device_id;
  elsif p_to = 'resolved' then
    if s.status = 'resolved' then return jsonb_build_object('changed', false, 'status', s.status); end if;
    if nullif(trim(p_note), '') is null then raise exception 'A resolution note is required' using errcode = '22023'; end if;
    update public.rescue_sos_events set status = 'resolved', resolved_at = now(), resolved_by = p_actor,
      acknowledged_at = coalesce(acknowledged_at, now()), acknowledged_by = coalesce(acknowledged_by, p_actor),
      resolution_note = left(p_note, 2000), updated_at = now() where id = p_sos;
    select exists(select 1 from public.rescue_sos_events where device_id = s.device_id and status <> 'resolved') into v_open;
    if not v_open then
      select * into d from public.rescue_devices where id = s.device_id for update;
      update public.rescue_devices set sos = false, sos_status = 'resolved', sos_resolved_at = now(), safety_status = 'safe_confirmed',
        mission_status = case when d.active_mission_id is null then 'ended' when d.operational_status = 'returning' then 'returning' else 'active' end,
        updated_at = now() where id = s.device_id;
      update public.rescue_missions set status = case when d.operational_status = 'returning' then 'returning' else 'active' end, updated_at = now()
        where id = d.active_mission_id;
    end if;
  else raise exception 'invalid SOS state' using errcode = '22023'; end if;
  insert into public.rescue_activity_events(device_id, mission_id, event_type, message, metadata)
  values (s.device_id, s.mission_id, 'sos_' || p_to,
          case p_to when 'acknowledged' then 'SOS acknowledged by Command' else 'SOS resolved by Command: ' || left(p_note, 2000) end,
          jsonb_build_object('sos_event_id', p_sos, 'actor_user_id', p_actor));
  return jsonb_build_object('changed', true, 'status', p_to);
end $$;

create or replace function public.rescue_rate_hit(p_bucket text, p_window_seconds integer)
returns integer language sql security invoker set search_path = '' as $$
  insert into public.rescue_rate_limits(bucket, window_start)
  values (p_bucket, to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds))
  on conflict (bucket, window_start) do update set hits = public.rescue_rate_limits.hits + 1
  returning hits;
$$;

-- The scheduler and the push queue replace this trigger. Keeping both would alert each phone twice.
drop trigger if exists rescue_messages_push_after_insert on public.rescue_messages;

-- 7. Existing open SOS flags get an event row, so that Command can acknowledge them.
insert into public.rescue_sos_events(device_id, mission_id, status, operational_status, latitude, longitude, accuracy, battery, raised_at, client_event_id)
select d.id, d.active_mission_id, 'raised', d.operational_status, d.last_lat, d.last_long, d.last_accuracy, d.battery,
       coalesce(d.sos_raised_at, d.updated_at, now()), 'migrated-open-sos'
from public.rescue_devices d
where d.sos and not exists (select 1 from public.rescue_sos_events s where s.device_id = d.id and s.status <> 'resolved');

-- Command lists rescuers by team, so a rescuer without a team would be invisible.
with orphan_team as (
  insert into public.rescue_teams(name, active, join_code_hash)
  select 'Unassigned', false, null where exists (select 1 from public.rescue_devices where team_id is null)
  returning id)
update public.rescue_devices set team_id = orphan_team.id from orphan_team where team_id is null;

-- 8. Deny by default ------------------------------------------------------------------
-- Browsers and phones never query these tables. All access goes through Edge
-- Functions, which check the caller and then use the service role.
do $$
declare t record; f record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'rescue\_%' loop
    execute format('alter table public.%I enable row level security', t.tablename);
    execute format('revoke all on public.%I from anon, authenticated', t.tablename);
    execute format('grant all on public.%I to service_role', t.tablename);
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and (p.proname like 'rescue\_%' or p.proname in ('sync_rescue_device_last_gps','notify_rescuer_push','dispatch_rescuer_safety_notifications','current_rescue_admin_role')) loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
revoke update, delete, truncate on public.rescue_audit_log from service_role;
-- Row rules already block public writes here. The table rights now say the same.
revoke insert, update, delete, truncate, references, trigger on public.external_people, public.external_status_summary from anon, authenticated;
grant usage on all sequences in schema public to service_role;
