-- Run outside an enclosing transaction for the concurrent index.
create index concurrently if not exists receipt_analytics_days
 on public.broadcast_recipients(sent_at,broadcast_id) where whatsapp_message_id is not null;
begin;
set local lock_timeout='3s';
create table if not exists public.meta_campaign_days(
 workspace uuid not null references public.accounts(id) on delete cascade,
 waba text not null, template text not null, day date not null,
 due timestamptz not null default now(), lease uuid, checked timestamptz,
 issue text, metrics jsonb, primary key(workspace,waba,template,day)
);
create index if not exists meta_campaign_due on public.meta_campaign_days(due);
alter table public.meta_campaign_days enable row level security;
revoke all on public.meta_campaign_days from public,anon,authenticated;
grant select,insert,update,delete on public.meta_campaign_days to service_role;

create table if not exists public.meta_campaign_sources(
 campaign uuid references public.broadcasts(id) on delete cascade,
 workspace uuid not null, waba text not null, template text not null, day date not null,
 primary key(campaign,day,waba,template),
 foreign key(workspace,waba,template,day) references public.meta_campaign_days on delete cascade
);
alter table public.meta_campaign_sources enable row level security;
revoke all on public.meta_campaign_sources from public,anon,authenticated;
grant select,insert on public.meta_campaign_sources to service_role;

-- Capture the account and template at send time. Only service-role sends enqueue collection.
create or replace function public.enqueue_campaign_day() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
 if current_user='service_role' and new.sent_at is not null and new.whatsapp_message_id is not null then
   insert into public.meta_campaign_days(workspace,waba,template,day,due)
   select b.account_id,w.waba_id,t.meta_template_id,(new.sent_at at time zone 'UTC')::date,
     date_trunc('day',new.sent_at,'UTC')+interval '24 hours 15 minutes'
   from public.broadcasts b join public.whatsapp_config w on w.account_id=b.account_id
   join public.message_templates t on t.account_id=b.account_id and t.name=b.template_name and t.language=b.template_language
   where b.id=new.broadcast_id and w.status='connected' and w.waba_id ~ '^[0-9]{1,30}$'
   and t.meta_template_id ~ '^[0-9]{1,30}$'
   on conflict do nothing;
   insert into public.meta_campaign_sources(campaign,workspace,waba,template,day)
   select b.id,b.account_id,w.waba_id,t.meta_template_id,(new.sent_at at time zone 'UTC')::date
   from public.broadcasts b join public.whatsapp_config w on w.account_id=b.account_id
   join public.message_templates t on t.account_id=b.account_id and t.name=b.template_name and t.language=b.template_language
   where b.id=new.broadcast_id and w.status='connected' and w.waba_id ~ '^[0-9]{1,30}$'
   and t.meta_template_id ~ '^[0-9]{1,30}$'
   on conflict do nothing;
 end if;
 return new;
exception when others then
 raise warning 'Meta reporting enqueue failed: %',sqlstate;
 return new;
end $$;
drop trigger if exists enqueue_campaign_day on public.broadcast_recipients;
create trigger enqueue_campaign_day after insert or update of sent_at,whatsapp_message_id on public.broadcast_recipients
 for each row execute function public.enqueue_campaign_day();

-- Claim completed UTC days in bounded batches. Reclaim expired leases after a worker failure.
create or replace function public.claim_campaign_days() returns setof public.meta_campaign_days
language plpgsql set search_path=pg_catalog,public as $$
begin
 return query
 with candidates as (
 select d.workspace,d.waba,d.template,d.day from public.meta_campaign_days d
 where due<=now() and day>=(now() at time zone 'UTC')::date-7
 and day<(now() at time zone 'UTC')::date
 order by due limit 4 for update skip locked
 )
 update public.meta_campaign_days d set lease=gen_random_uuid(),due=now()+interval '10 minutes'
 from candidates c where (d.workspace,d.waba,d.template,d.day)=(c.workspace,c.waba,c.template,c.day)
 returning d.*;
end $$;

create or replace function public.campaign_metric_days(tenant uuid,source_id uuid)
returns table(day date,sent bigint,delivered bigint,shared boolean,checked timestamptz,issue text,metrics jsonb)
language sql stable set search_path=pg_catalog,public as $$
 with daily as (
 select (r.sent_at at time zone 'UTC')::date as dt,b.template_name,b.template_language,
 count(*) as sent,count(*) filter(where r.delivered_at is not null or r.read_at is not null or r.replied_at is not null or r.status in ('delivered','read','replied')) as delivered
 from public.broadcasts b join public.broadcast_recipients r on r.broadcast_id=b.id
 where b.account_id=tenant and b.id=source_id and r.sent_at is not null and r.whatsapp_message_id is not null
 group by 1,2,3
 )
 select a.dt,a.sent,a.delivered,exists(
 select 1 from public.broadcast_recipients r join public.broadcasts other on other.id=r.broadcast_id
 where other.account_id=tenant and other.id<>source_id and other.template_name=a.template_name
 and other.template_language=a.template_language and r.whatsapp_message_id is not null
 and r.sent_at >= (a.dt::timestamp at time zone 'UTC') and r.sent_at < ((a.dt+1)::timestamp at time zone 'UTC')
 ),d.checked,d.issue,d.metrics
 from daily a
 left join public.meta_campaign_sources s on s.workspace=tenant and s.campaign=source_id and s.day=a.dt
 left join public.meta_campaign_days d on d.workspace=tenant and d.day=a.dt and d.waba=s.waba and d.template=s.template
 order by a.dt
$$;
revoke all on function public.claim_campaign_days(),public.campaign_metric_days(uuid,uuid) from public,anon,authenticated;
grant execute on function public.claim_campaign_days(),public.campaign_metric_days(uuid,uuid) to service_role;
insert into public.meta_campaign_days(workspace,waba,template,day,due)
select distinct b.account_id,w.waba_id,t.meta_template_id,(r.sent_at at time zone 'UTC')::date,
 date_trunc('day',r.sent_at,'UTC')+interval '24 hours 15 minutes'
from public.broadcast_recipients r join public.broadcasts b on b.id=r.broadcast_id
join public.whatsapp_config w on w.account_id=b.account_id and w.status='connected'
join public.message_templates t on t.account_id=b.account_id and t.name=b.template_name and t.language=b.template_language
where r.whatsapp_message_id is not null and r.sent_at>=now()-interval '7 days'
and r.sent_at>=w.connected_at and w.waba_id ~ '^[0-9]{1,30}$' and t.meta_template_id ~ '^[0-9]{1,30}$'
on conflict do nothing;
insert into public.meta_campaign_sources(campaign,workspace,waba,template,day)
select distinct b.id,b.account_id,w.waba_id,t.meta_template_id,(r.sent_at at time zone 'UTC')::date
from public.broadcast_recipients r join public.broadcasts b on b.id=r.broadcast_id
join public.whatsapp_config w on w.account_id=b.account_id and w.status='connected'
join public.message_templates t on t.account_id=b.account_id and t.name=b.template_name and t.language=b.template_language
join public.meta_campaign_days d on d.workspace=b.account_id and d.waba=w.waba_id and d.template=t.meta_template_id and d.day=(r.sent_at at time zone 'UTC')::date
where r.whatsapp_message_id is not null and r.sent_at>=now()-interval '7 days' and r.sent_at>=w.connected_at
and not exists(select 1 from public.meta_campaign_sources old where old.campaign=b.id and old.day=d.day)
on conflict do nothing;
notify pgrst,'reload schema';
commit;
