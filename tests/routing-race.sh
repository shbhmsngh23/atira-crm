#!/usr/bin/env bash
# Run from repository root. No network, host mounts or real tenant data.
set -euo pipefail
container=$(docker run --pull=never -d --network none --rm --user postgres --entrypoint sh ghcr.io/supabase/postgres:17.6.1.158 -ec '
  initdb -D /tmp/rotation --auth-local=trust --auth-host=reject >/dev/null
  exec postgres -D /tmp/rotation -k /tmp -h ""')
trap 'docker stop -t 2 "$container" >/dev/null || true' EXIT
sql() {
  docker exec -i "$container" psql -h /tmp -U postgres -d postgres -XqAt -v ON_ERROR_STOP=1 "$@"
}
for i in {1..30}; do
  if sql -c 'select 1' >/dev/null 2>&1; then break; fi
  sleep 1
done
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create table accounts(id uuid primary key);
create table account_memberships(account_id uuid,user_id uuid,role text);
create table conversations(id uuid primary key,account_id uuid,contact_id uuid,status text,assigned_agent_id uuid,updated_at timestamptz);
insert into accounts values(md5('workspace')::uuid);
insert into account_memberships select id,md5('agent'||n)::uuid,'agent' from accounts cross join generate_series(1,3)n;
insert into conversations select md5('chat'||n)::uuid,id,md5('person')::uuid,'open' from accounts cross join generate_series(1,12)n;
SQL
sql <supabase/migrations/057_automation_routing.sql
pids=()
for i in {1..12} 1 1 2 3; do
  sql -c "set role service_role; select route_automation_chat(md5('workspace')::uuid,md5('person')::uuid,md5('chat$i')::uuid,null)" >/dev/null &
  pids+=("$!")
done
for pid in "${pids[@]}"; do wait "$pid"; done
result=$(sql -c "select count(*) from conversations where assigned_agent_id is not null group by assigned_agent_id order by 1")
[[ "$result" == $'4\n4\n4' ]] || { echo "Unexpected distribution $result"; exit 1; }
echo 'PASS 16 concurrent requests, 12 chats, 4 assignments per agent'
