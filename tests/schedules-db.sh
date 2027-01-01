#!/usr/bin/env bash
# Synthetic database, no network or published ports.
set -euo pipefail
pg=$(docker run --pull=never --network none --rm -d --user postgres --entrypoint sh ghcr.io/supabase/postgres:17.6.1.158 -ec '
  initdb -D /tmp/fixture --auth-local=trust --auth-host=trust >/dev/null
  exec postgres -D /tmp/fixture -h 127.0.0.1 -k /tmp')
cleanup() {
  docker stop -t 1 "$pg" >/dev/null || true
}
trap cleanup EXIT
sql(){ docker exec -i "$pg" psql -h /tmp -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"; }
for i in {1..30}; do if sql -c 'select 1' >/dev/null 2>&1; then break; fi; sleep 1; done
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role bypassrls;
create table automations(id uuid primary key,account_id uuid,is_active boolean,trigger_type text,trigger_config jsonb);
create table contacts(id uuid primary key,account_id uuid,phone text);
create table tags(id uuid primary key,account_id uuid);
create table contact_tags(contact_id uuid,tag_id uuid);
grant select on all tables in schema public to service_role;
create function broadcast_allowed(uuid,text) returns boolean language sql as $$select $2 <> '555555555'$$;
insert into automations select md5('rule')::uuid,md5('tenant')::uuid,true,'time_based',jsonb_build_object('zone','Asia/Kolkata','tag_id',md5('tag')::uuid,'schedule',to_char(now() at time zone 'Asia/Kolkata','HH24:MI'),'days',jsonb_build_array(extract(dow from now() at time zone 'Asia/Kolkata')::int),'audience_confirmed',true);
insert into contacts values(md5('yes')::uuid,md5('tenant')::uuid,'777777777'),(md5('stop')::uuid,md5('tenant')::uuid,'555555555'),(md5('foreign')::uuid,md5('b')::uuid,'666666666');
insert into tags values(md5('tag')::uuid,md5('tenant')::uuid);
insert into contact_tags select id,md5('tag')::uuid from contacts;
SQL
for i in 1 2; do sql <supabase/migrations/069_scheduled_automations.sql; done
[[ $(sql -c "select has_function_privilege('authenticated','prepare_schedules()','execute')") == f ]]
[[ $(sql -c "set role service_role;select prepare_schedules()") == 2 ]]
[[ $(sql -c "set role service_role;select prepare_schedules()") == 0 ]]
sql -c 'update automations set is_active=false'
[[ $(sql -c "set role service_role;select count(*) from claim_scheduled_contact()") == 0 ]]
sql -c 'update automations set is_active=true'
[[ $(sql -c "set role service_role;select person=md5('yes')::uuid from claim_scheduled_contact()") == t ]]
[[ $(sql -c "set role service_role;select count(*) from claim_scheduled_contact()") == 0 ]]
echo 'PASS schedule grants, snapshot, tenant isolation, pause, suppression and single claim'
