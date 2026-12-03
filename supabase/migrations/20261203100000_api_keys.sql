-- Public REST API (/api/v1): other tools pull and edit CRM data with an API key.
-- A key belongs to one business and carries its own permission level:
--   permissions = {
--     "leads":   "none" | "read" | "write",
--     "objects": { "<object type id>": "read" | "write", "*": "read" }   -- "*" = every table not listed
--   }
-- The raw key is shown once when created; only its SHA-256 is stored. Keys are created, listed and
-- revoked through /api/org/api-keys (owners and admins only), never from the browser's Supabase client.

create table api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  key_prefix text not null,            -- first characters, to recognise a key in the list
  key_hash text not null unique,       -- sha256 hex of the full key
  permissions jsonb not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz
);
create index api_keys_org_idx on api_keys (org_id);

-- What keys did: every write and every failed request (reads that succeed are not logged, to keep it light).
create table api_audit (
  id bigint generated always as identity primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  key_id uuid references api_keys(id) on delete cascade,
  method text not null,
  path text not null,
  status integer not null,
  detail text,
  at timestamptz not null default now()
);
create index api_audit_org_at_idx on api_audit (org_id, at desc);
create index api_audit_key_idx on api_audit (key_id, at desc);

alter table api_keys enable row level security;
alter table api_audit enable row level security;
-- Admins may read; nobody writes from the browser (the API routes use the service role).
create policy "admins read api_keys" on api_keys for select using (org_id in (select my_admin_org_ids()));
create policy "admins read api_audit" on api_audit for select using (org_id in (select my_admin_org_ids()));

-- Incremental pulls ("what changed since…") and syncing with another tool's ids.
alter table contacts add column updated_at timestamptz not null default now();
update contacts set updated_at = coalesce(last_activity_at, created_at);
create or replace function touch_contact() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger contacts_touch before update on contacts for each row execute function touch_contact();
create index contacts_org_updated_idx on contacts (org_id, updated_at desc);

-- The other tool's id for this lead / record. Unique per business, so "create or update by external id" is safe.
alter table contacts add column external_ref text;
create unique index contacts_org_external_ref_key on contacts (org_id, external_ref) where external_ref is not null;
create unique index records_type_external_ref_key on records (object_type_id, external_ref) where external_ref is not null;

-- Keep the audit log to 30 days.
do $$ begin
  perform cron.unschedule('prune-api-audit') where exists (select 1 from cron.job where jobname = 'prune-api-audit');
end $$;
select cron.schedule('prune-api-audit', '31 3 * * *', $$delete from public.api_audit where at < now() - interval '30 days'$$);
