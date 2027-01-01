begin;
set local lock_timeout='2s';
-- Snapshot the tagged audience once per local day. Never infer an audience from legacy cron text.
create table if not exists public.schedule_runs(
 automation_id uuid references public.automations(id) on delete cascade,
 local_day date, config jsonb not null, started timestamptz not null default now(),
 primary key(automation_id,local_day)
);
create table if not exists public.schedule_targets(
 automation_id uuid, local_day date, contact_id uuid references public.contacts(id) on delete cascade,
 claimed_at timestamptz, primary key(automation_id,local_day,contact_id),
 foreign key(automation_id,local_day) references public.schedule_runs on delete cascade
);
create index if not exists schedule_ready on public.schedule_targets(local_day,automation_id,contact_id) where claimed_at is null;
alter table public.schedule_runs enable row level security;
alter table public.schedule_targets enable row level security;
revoke all on public.schedule_runs, public.schedule_targets from public,anon,authenticated;
grant select,insert,update,delete on public.schedule_runs,public.schedule_targets to service_role;
create or replace function public.prepare_schedules() returns bigint language sql
set search_path=pg_catalog,public as $$
 with configs as materialized (
 select a.id,a.account_id,a.trigger_config::jsonb cfg,
 timezone(z.name,now()) as wall
 from public.automations a join pg_timezone_names z on z.name=a.trigger_config->>'zone'
 where a.is_active and a.trigger_type='time_based'
 and a.trigger_config->>'schedule' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 and a.trigger_config->>'audience_confirmed'='true'
 ), due as (
 insert into public.schedule_runs(automation_id,local_day,config)
 select id,slot::date,cfg from configs cross join lateral (select wall::date + (cfg->>'schedule')::time - case when wall::time < (cfg->>'schedule')::time then interval '1 day' else interval '0 days' end as slot) d
 where (cfg->'days') @> jsonb_build_array(extract(dow from slot)::int)
 and wall - slot >= interval '0 minutes'
 and wall - slot < interval '15 minutes'
 on conflict do nothing returning *
 ), queued as (
 insert into public.schedule_targets(automation_id,local_day,contact_id)
 select d.automation_id,d.local_day,c.id from due d
 join configs a on a.id=d.automation_id
 join public.tags t on t.id::text=d.config->>'tag_id' and t.account_id=a.account_id
 join public.contact_tags ct on ct.tag_id=t.id
 join public.contacts c on c.id=ct.contact_id and c.account_id=a.account_id
 on conflict do nothing returning 1
 ), cleanup as (delete from public.schedule_runs where started<now()-interval '7 days')
 select count(*) from queued
$$;
create or replace function public.claim_scheduled_contact() returns table(rule_id uuid,tenant uuid,person uuid,settings jsonb)
language sql set search_path=pg_catalog,public as $$
 with picked as (
 select q.automation_id,q.local_day,q.contact_id,r.config,a.account_id
 from public.schedule_targets q join public.schedule_runs r using(automation_id,local_day)
 join public.automations a on a.id=q.automation_id and a.trigger_type='time_based' and a.is_active and r.config=a.trigger_config::jsonb
 join public.contacts c on c.id=q.contact_id and c.account_id=a.account_id
 join public.tags t on t.id::text=r.config->>'tag_id' and t.account_id=a.account_id
 join public.contact_tags ct on ct.tag_id=t.id and ct.contact_id=c.id
 where q.claimed_at is null and r.started>now()-interval '6 hours'
 and public.broadcast_allowed(a.account_id,regexp_replace(c.phone,'[^0-9]','','g'))
 order by r.started,q.contact_id limit 1 for update of q skip locked
 )
 update public.schedule_targets q set claimed_at=now() from picked p
 where (q.automation_id,q.local_day,q.contact_id)=(p.automation_id,p.local_day,p.contact_id)
 returning p.automation_id,p.account_id,p.contact_id,p.config
$$;
revoke all on function public.prepare_schedules(),public.claim_scheduled_contact() from public,anon,authenticated;
grant execute on function public.prepare_schedules(),public.claim_scheduled_contact() to service_role;
notify pgrst,'reload schema';
commit;
