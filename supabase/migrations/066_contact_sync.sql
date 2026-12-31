begin;
create table connector_states (
 digest text primary key, account_id uuid not null references accounts on delete cascade,
 owner_id uuid not null, provider text not null, destination text not null,
 expires_at timestamptz not null default now()+interval '10 minutes'
);
create index connector_expiry on connector_states(expires_at);
create table connector_accounts (
 id uuid primary key default gen_random_uuid(), account_id uuid not null references accounts on delete cascade,
 owner_id uuid not null, provider text not null check(provider in ('HubSpot','Salesforce','Zoho','Google Sheets')),
 destination text not null, credentials text not null, locked_until timestamptz not null default now(),
 status text not null default 'Connected', unique(account_id,provider)
);
create table connector_pairs (
 id uuid primary key default gen_random_uuid(), connection_id uuid not null references connector_accounts on delete cascade,
 contact_id uuid not null references contacts on delete cascade, remote_id text not null,
 baseline text, status text not null default 'Pending', checked_at timestamptz, due timestamptz not null default now(),
 unique(connection_id,contact_id), unique(connection_id,remote_id)
);
create index connector_due on connector_pairs(due);
alter table connector_states enable row level security;
alter table connector_accounts enable row level security;
alter table connector_pairs enable row level security;
revoke all on connector_states,connector_accounts,connector_pairs from public,authenticated,anon;
grant select,insert,update,delete on connector_states,connector_accounts,connector_pairs to service_role;
commit;
