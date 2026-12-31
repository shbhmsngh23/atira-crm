#!/usr/bin/env bash
# Isolated synthetic PostgreSQL + PostgREST test. No published ports or production credentials.
set -euo pipefail
pg=$(docker run --pull=never --network none --rm -d --user postgres --entrypoint sh ghcr.io/supabase/postgres:17.6.1.158 -ec '
  initdb -D /tmp/fixture --auth-local=trust --auth-host=trust >/dev/null
  exec postgres -D /tmp/fixture -h 127.0.0.1 -k /tmp')
api=''
cleanup() {
  if [[ -n "$api" ]]; then docker stop -t 1 "$api" >/dev/null || true; fi
  docker stop -t 1 "$pg" >/dev/null || true
}
trap cleanup EXIT
sql(){ docker exec -i "$pg" psql -h /tmp -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
for i in {1..30}; do if sql -c 'select 1' >/dev/null 2>&1; then break; fi; sleep 1; done
sql <<'SQL'
create role authenticated;
create role anon;
create role service_role;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$select (current_setting('request.jwt.claims')::jsonb->>'sub')::uuid$$;
create table accounts(id uuid primary key);
create table profiles(user_id uuid,account_id uuid);
create function is_account_member(uuid,text) returns boolean language sql stable as $$select false$$;
insert into accounts values(md5('team')::uuid);
insert into profiles select md5('agent')::uuid,id from accounts;
grant select on profiles to authenticated;
create function public.policy_write_probe() returns void language sql as $$ select pg_catalog.pg_sleep(0) $$;
SQL
sql <supabase/migrations/062_workspace_access.sql
sql -c "insert into workspace_access(account_id,mask_numbers,allowed,changed_by) select id,true,array['192.0.2.0/24']::cidr[],md5('owner')::uuid from accounts"
sql <supabase/migrations/063_integration_privacy.sql
[[ $(sql -c "set role service_role; select integration_mask_numbers(md5('team')::uuid)") == t ]]
[[ $(sql -c "select has_function_privilege('authenticated','public.integration_mask_numbers(uuid)','execute')") == f ]]
export PGRST_JWT_SECRET=$(node -p 'require("crypto").randomBytes(32).toString("hex")')
api=$(docker run --rm -d --pull=never --network "container:$pg" -e PGRST_JWT_SECRET -e PGRST_DB_URI=postgres://postgres@127.0.0.1:5432/postgres -e PGRST_DB_ANON_ROLE=anon -e PGRST_DB_PRE_REQUEST=public.check_workspace_access "${TEST_POSTGREST_IMAGE:-postgrest/postgrest:v16.8}")
probe(){
  local jwt
  jwt=$(node -e '
  const crypto=require("node:crypto");
  const encode=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
  const input=encode({alg:"HS256",typ:"JWT"})+"."+encode({role:"authenticated",sub:crypto.createHash("md5").update("agent").digest("hex"),atira_ip:process.argv[1],exp:Number(process.argv[2])+120});
  console.log(input+"."+crypto.createHmac("sha256",process.env.PGRST_JWT_SECRET).update(input).digest("base64url"))' "$1" "$(docker exec "$pg" date +%s)")
  shift
  docker exec "$pg" curl --silent --show-error --max-time 10 --retry 5 --retry-connrefused -D - -o /dev/null -H "Authorization: Bearer $jwt" "$@"
}
url=http://127.0.0.1:3000
result=$(probe 192.0.2.8 "$url/profiles")
echo "$result"
grep -qi '^x-atira-mask: yes' <<<"$result"
grep -q '200 OK' <<<"$result"
probe 203.0.113.4 "$url/profiles" | grep '403'
write=$(probe 192.0.2.8 -X POST -H 'Content-Type: application/json' -d '{}' "$url/rpc/policy_write_probe")
echo "$write"
grep -q '204' <<<"$write"
grep -qi '^x-atira-mask: yes' <<<"$write"
head=$(probe 192.0.2.8 --head "$url/profiles")
grep -qi '^x-atira-mask: yes' <<<"$head"
echo 'PASS PostgREST returned mask header and denied outside IP'
