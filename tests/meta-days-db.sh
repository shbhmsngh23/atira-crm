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
create table accounts(id uuid primary key);
create table broadcasts(id uuid primary key,account_id uuid,template_name text,template_language text);
create table broadcast_recipients(broadcast_id uuid,sent_at timestamptz,whatsapp_message_id text,status text,delivered_at timestamptz,read_at timestamptz,replied_at timestamptz);
create table whatsapp_config(account_id uuid,waba_id text,status text,connected_at timestamptz);
create table message_templates(account_id uuid,name text,language text,meta_template_id text);
grant select,insert,update on all tables in schema public to service_role;
insert into accounts values(md5('a')::uuid),(md5('b')::uuid);
insert into broadcasts select md5(n)::uuid,md5('a')::uuid,'sale','en' from unnest(array['one','two'])n;
insert into whatsapp_config values(md5('a')::uuid,'111','connected',now()-interval '10 days');
insert into message_templates values(md5('a')::uuid,'sale','en','222');
SQL
for i in 1 2; do sql <supabase/migrations/071_meta_campaign_metrics.sql; done
[[ $(sql -c "select has_function_privilege('authenticated','claim_campaign_days()','execute') or has_table_privilege('anon','meta_campaign_days','select')") == f ]]
receipt(){ sql -c "set role service_role; insert into broadcast_recipients select md5('$1')::uuid,now()-interval '2 days','$2','read',now(),now(),null"; }
receipt one first
receipt one second
[[ $(sql -c 'set role service_role; select count(*) from claim_campaign_days()') == 1 ]]
[[ $(sql -c 'set role service_role; select count(*) from claim_campaign_days()') == 0 ]]
report(){ sql -c "set role service_role;select sent,delivered,shared from campaign_metric_days(md5('$1')::uuid,md5('one')::uuid)"; }
[[ $(report a) == '2|2|f' && -z $(report b) ]]
receipt two third
[[ $(report a) == '2|2|t' ]]
sql -c "update message_templates set meta_template_id='333';update meta_campaign_days set issue='disabled'"
[[ $(sql -c "set role service_role;select issue from campaign_metric_days(md5('a')::uuid,md5('one')::uuid)") == disabled ]]
echo 'PASS Meta daily receipts, duplicate prevention, leases, workspace isolation and shared campaigns'
