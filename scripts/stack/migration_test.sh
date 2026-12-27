#!/usr/bin/env bash
# Upgrades a copy of the live structure with old-style data, checks that nothing is lost,
# restores a backup, then rolls back. Uses the database container that up.sh started.
set -euo pipefail
cd "$(dirname "$0")/../.."
sql() { docker exec -i rg-db psql -qXAt -v ON_ERROR_STOP=1 -U postgres -d "$1"; }
fresh() { echo "drop database if exists $1; create database $1;" | sql postgres; }
check() { [ "$2" = "$3" ] && echo "ok   $1" || { echo "FAIL $1: got '$2', expected '$3'"; exit 1; }; }
fresh mig
sql mig <<'SQL'
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as 'select null::uuid'; create function auth.jwt() returns jsonb language sql as 'select null::jsonb';
SQL
sql mig < supabase/migrations/20260901100000_live_baseline.sql 2>/dev/null
sql mig <<'SQL'
alter table public.rescue_messages disable trigger rescue_messages_push_after_insert;
insert into rescue_teams(id,name,join_code_hash,join_code_display) values ('00000000-0000-4000-9000-000000000001','Alpha','h','ALPHA');
insert into rescue_devices(id,team_id,rescuer_name,phone,token_hash,approval_status,address,blood_group,emergency_contact_name,emergency_contact_phone,deployment_district,profile_photo_data_url,rescuer_pin_hash)
select ('00000000-0000-4000-a000-'||lpad(i::text,12,'0'))::uuid, case when i<150 then '00000000-0000-4000-9000-000000000001'::uuid end,'Rescuer '||i,'98'||lpad(i::text,8,'0'),'t'||i,'approved','x','O+','x','9800000000','Kaski','data:image/png;base64,x','old'
from generate_series(1,153) i;
insert into rescue_missions(device_id,started_at) select id, now()-interval '60 days' from rescue_devices limit 114;
update rescue_devices d set active_mission_id=m.id, mission_status='active', operational_status='on_mission' from rescue_missions m where m.device_id=d.id;
insert into rescue_locations(device_id,mission_id,recorded_at,latitude,longitude) select d.id,d.active_mission_id,now()-(i||' minutes')::interval,27.7,85.3 from (select * from rescue_devices where active_mission_id is not null limit 34) d, generate_series(1,100) i;
insert into rescue_messages(device_id,message) select id,'hello' from rescue_devices;
update rescue_devices set sos=true,sos_status='raised',sos_raised_at=now()-interval '100 days' where id='00000000-0000-4000-a000-000000000002';
insert into rescue_sos_events(device_id,raised_at) values ('00000000-0000-4000-a000-000000000002',now()-interval '100 days');
update rescue_devices set sos=true,sos_status='raised' where id='00000000-0000-4000-a000-000000000003';
SQL
FP="select md5(string_agg(x,'|' order by x)) from (select concat_ws(',',id,rescuer_name,phone,token_hash,rescuer_pin_hash,active_mission_id,mission_status,last_lat,sos) x from rescue_devices union all select concat_ws(',',id,device_id,recorded_at,latitude) from rescue_locations union all select concat_ws(',',id,device_id,message) from rescue_messages union all select concat_ws(',',id,device_id,started_at,status) from rescue_missions) t"
schema() { docker exec rg-db pg_dump -s --no-owner --no-privileges -U postgres "$1" -n public | grep -v -e '^--' -e '^$' -e '^SET' -e restrict; }
before=$(echo "$FP" | sql mig); schema mig > /tmp/schema_before
# On Supabase the service_role already exists, as it does here.
sql mig < <(echo 'begin;'; cat supabase/migrations/20261223000100_tenancy_and_reliability.sql; echo 'commit;')
check "every device, position, message and mission is unchanged" "$(echo "$FP" | sql mig)" "$before"
check "rescuers without a team stay visible" "$(echo "select count(*) from rescue_devices d join rescue_teams t on t.id=d.team_id where t.org_id is not null" | sql mig)" 153
check "each open SOS has exactly one event" "$(echo "select count(*) from rescue_sos_events where status='raised'" | sql mig)" 2
check "old open SOS can be acknowledged" "$(echo "select rescue_sos_transition(id,null,'acknowledged')->>'changed' from rescue_sos_events limit 1" | sql mig)" true
check "tables readable by the public" "$(echo "select count(*) from information_schema.role_table_grants where table_schema='public' and table_name like 'rescue\\_%' and grantee in ('anon','authenticated')" | sql mig)" 0
check "tables without row security" "$(echo "select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity" | sql mig)" 0
fresh mig_restore
docker exec rg-db sh -c 'pg_dump -Fc -U postgres mig > /tmp/b.dump && pg_restore -U postgres -d mig_restore --exit-on-error /tmp/b.dump'
check "a restored backup has the same data" "$(echo "$FP" | sql mig_restore)" "$(echo "$FP" | sql mig)"
sql mig < supabase/rollback/20261223000100_down.sql
schema mig > /tmp/schema_after
check "rollback returns the old structure" "$(diff /tmp/schema_before /tmp/schema_after | grep -v 'DISABLE TRIGGER' | grep -c '^[<>]' || true)" 0
check "rollback keeps the operational data" "$(echo "$FP" | sql mig)" "$before"
