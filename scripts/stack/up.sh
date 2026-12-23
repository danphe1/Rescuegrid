#!/usr/bin/env bash
# Starts a throwaway backend for tests: Postgres, PostgREST, Supabase Auth and the Edge Functions.
# All keys below are fixed test values. They must never be used anywhere else.
set -euo pipefail
cd "$(dirname "$0")/../.."
DENO="${DENO:-deno}"
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
SECRET=local-test-only-jwt-secret-0123456789abcdef
RUN=.stack; mkdir -p "$RUN"
scripts/stack/down.sh
docker run -d --name rg-db -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:54322:5432 postgres:17-alpine >/dev/null
psql() { docker exec -i rg-db psql -qX -v ON_ERROR_STOP=1 -U postgres "$@"; }
for _ in $(seq 60); do docker exec rg-db pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1 && break; sleep 0.5; done
psql <<'SQL'
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create role authenticator login noinherit password 'postgres'; grant anon, authenticated, service_role to authenticator;
create role supabase_auth_admin login createrole password 'postgres'; create schema auth authorization supabase_auth_admin;
alter role supabase_auth_admin set search_path = auth; create extension pgcrypto; grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
SQL
jwt() { python3 - "$SECRET" "$1" <<'PY'
import sys,hmac,hashlib,base64,json
b=lambda x:base64.urlsafe_b64encode(x).rstrip(b'=').decode()
h=b(b'{"alg":"HS256","typ":"JWT"}')+'.'+b(json.dumps({"role":sys.argv[2],"iss":"local","exp":4102444800}).encode())
print(h+'.'+b(hmac.new(sys.argv[1].encode(),h.encode(),hashlib.sha256).digest()))
PY
}
SERVICE=$(jwt service_role); ANON=$(jwt anon)
docker run -d --name rg-rest --network host -e PGRST_DB_URI=postgresql://authenticator:postgres@127.0.0.1:54322/postgres \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e PGRST_JWT_SECRET=$SECRET -e PGRST_DB_MAX_ROWS=1000 \
  -e PGRST_SERVER_PORT=54323 -e PGRST_DB_POOL=20 postgrest/postgrest:v12.2.12 >/dev/null
docker run -d --name rg-auth --network host -e GOTRUE_API_HOST=127.0.0.1 -e GOTRUE_API_PORT=54324 -e API_EXTERNAL_URL=http://127.0.0.1:54321/auth/v1 \
  -e GOTRUE_DB_DRIVER=postgres -e DATABASE_URL="postgres://supabase_auth_admin:postgres@127.0.0.1:54322/postgres?search_path=auth" \
  -e GOTRUE_SITE_URL=http://127.0.0.1:4173 -e GOTRUE_JWT_SECRET=$SECRET -e GOTRUE_JWT_EXP=3600 -e GOTRUE_JWT_AUD=authenticated \
  -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated -e GOTRUE_JWT_ADMIN_ROLES=service_role -e GOTRUE_DISABLE_SIGNUP=true -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true \
  -e GOTRUE_MFA_TOTP_ENROLL_ENABLED=true -e GOTRUE_MFA_TOTP_VERIFY_ENABLED=true -e GOTRUE_RATE_LIMIT_TOKEN_REFRESH=10000 \
  supabase/gotrue:v2.177.0 >/dev/null
for _ in $(seq 80); do curl -sf --noproxy '*' 127.0.0.1:54324/health >/dev/null && curl -sf --noproxy '*' 127.0.0.1:54323/ >/dev/null && break; sleep 0.5; done
psql <<'SQL'
grant usage on schema auth to postgres, authenticated, service_role;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
SQL
for f in supabase/migrations/*.sql; do psql --single-transaction < "$f" || { echo "failed: $f"; exit 1; }; done
docker kill -s SIGUSR1 rg-rest >/dev/null
cat > "$RUN/env" <<ENV
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SERVICE_ROLE_KEY=$SERVICE
SUPABASE_ANON_KEY=$ANON
AUTH_URL=http://127.0.0.1:54324
REST_URL=http://127.0.0.1:54323
ALLOWED_ORIGINS=http://127.0.0.1:4173
PIN_PEPPER=local-test-pepper
SCHEDULER_SECRET=local-test-scheduler-secret-0001
REQUIRE_MFA=${REQUIRE_MFA:-false}
VAPID_PUBLIC_KEY=${VAPID_PUBLIC_KEY:-}
VAPID_PRIVATE_KEY=${VAPID_PRIVATE_KEY:-}
VAPID_SUBJECT=${VAPID_SUBJECT:-}
ENV
set -a; . "$RUN/env"; set +a
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
FUNCTIONS=$(cd supabase/functions && ls -d rescue-*/ | tr -d / | grep -v -e '^rescue-command-center$' -e '^rescue-field$' -e '^rescue-register-link$')
nohup "$DENO" run --config supabase/functions/deno.json --allow-net --allow-env --allow-read scripts/stack/gateway.ts $FUNCTIONS > "$RUN/gateway.log" 2>&1 &
echo $! > "$RUN/gateway.pid"
for _ in $(seq 120); do grep -q 'gateway ready' "$RUN/gateway.log" && { echo "stack ready on http://127.0.0.1:54321"; exit 0; }; sleep 0.5; done
tail -20 "$RUN/gateway.log"; exit 1
