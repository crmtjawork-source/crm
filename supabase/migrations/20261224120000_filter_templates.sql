-- Saved filters ("תבניות סינון"): a named set of conditions for one kind of
-- list, shared with the whole team or kept to its creator.
create table filter_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  scope text not null,                    -- 'leads' (leads + pipelines) | 'tasks' | 'object:<type id>'
  name text not null check (length(btrim(name)) between 1 and 80),
  filter jsonb not null,                  -- {match, conds[]}
  shared boolean not null default true,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index filter_templates_org_scope_idx on filter_templates (org_id, scope);
alter table filter_templates enable row level security;

create policy "read team and own filter templates" on filter_templates for select
  using (org_id in (select my_org_ids()) and (shared or created_by = (select auth.uid())));
create policy "members create filter templates" on filter_templates for insert
  with check (org_id in (select my_org_ids()) and created_by = (select auth.uid()));
-- Changed or removed by whoever made it; a team one also by a manager.
create policy "creator or manager updates filter templates" on filter_templates for update
  using (org_id in (select my_org_ids()) and (created_by = (select auth.uid()) or (shared and org_id in (select my_admin_org_ids()))))
  with check (org_id in (select my_org_ids()) and (created_by = (select auth.uid()) or (shared and org_id in (select my_admin_org_ids()))));
create policy "creator or manager deletes filter templates" on filter_templates for delete
  using (org_id in (select my_org_ids()) and (created_by = (select auth.uid()) or (shared and org_id in (select my_admin_org_ids()))));
