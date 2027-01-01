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
create table broadcasts(id uuid primary key,account_id uuid);
create table broadcast_recipients(broadcast_id uuid,contact_id uuid,delivered_at timestamptz);
create table conversations(id uuid primary key,account_id uuid,contact_id uuid,channel text);
create table commerce_carts(account_id uuid,conversation_id uuid,created_at timestamptz,state text,shopify_order text,finance jsonb,refund_state text);
grant select on all tables in schema public to service_role;
insert into accounts values(md5('a')::uuid),(md5('b')::uuid);
insert into broadcasts select md5(n)::uuid,md5(case when n='foreign' then 'b' else 'a' end)::uuid from unnest(array['old','new','foreign','future']) n;
insert into conversations values(md5('chat')::uuid,md5('a')::uuid,md5('buyer')::uuid,'whatsapp');
insert into broadcast_recipients select md5(n)::uuid,md5('buyer')::uuid,'2026-01-01'::date+d from (values('old',1),('new',3),('foreign',4),('future',8)) s(n,d);
insert into commerce_carts select md5('a')::uuid,md5('chat')::uuid,'2026-01-07','ordered',n::text,jsonb_build_object('currency',case when n=3 then 'USD' else 'INR' end,'status','PARTIALLY_REFUNDED','total','100.50','refunded','20.00','checked','2026-01-08'),case when n=2 then 'verifying' end from generate_series(1,3)n;
SQL
for i in 1 2; do sql <supabase/migrations/070_campaign_returns.sql; done
[[ $(sql -c "select has_function_privilege('authenticated','campaign_returns(uuid,uuid,integer)','execute') or has_table_privilege('authenticated','campaign_spend','select')") == f ]]
report(){ sql -c "set role service_role;select currency_code,orders,gross,refunds from campaign_returns(md5('a')::uuid,md5('$1')::uuid,$2)"; }
for name in foreign old future; do [[ -z $(report "$name" 7) ]]; done
[[ -z $(report new 1) && -z $(report new 15) ]]
[[ $(report new 7) == $'INR|1|100.50|20.00\nUSD|1|100.50|20.00\n|1||' ]]
echo 'PASS campaign access, time windows, last delivery, currency separation and refund holds'
