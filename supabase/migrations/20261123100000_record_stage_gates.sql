-- Stage gates for custom-object records (e.g. clients whose "status" field is the stage):
-- same idea as stage_gates (pipeline deals), but a stage here is an option value of the
-- object type's stage field. Additive only.

create table record_stage_gates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  object_type_id uuid not null references object_types(id) on delete cascade,
  stage_value text not null,
  direction text not null default 'leave' check (direction in ('enter', 'leave')),
  target_value text,
  kind text not null check (kind in ('check', 'file')),
  label text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index record_stage_gates_type_idx on record_stage_gates (object_type_id, stage_value);
alter table record_stage_gates enable row level security;
create policy "members read record_stage_gates" on record_stage_gates for select using (org_id in (select my_org_ids()));
create policy "admins manage record_stage_gates" on record_stage_gates for all
  using (org_id in (select my_admin_org_ids())) with check (org_id in (select my_admin_org_ids()));

create table record_gate_checks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  record_id uuid not null references records(id) on delete cascade,
  gate_id uuid not null references record_stage_gates(id) on delete cascade,
  done_by uuid default auth.uid() references auth.users(id) on delete set null,
  done_at timestamptz not null default now(),
  unique (record_id, gate_id)
);
alter table record_gate_checks enable row level security;
create policy "members read record gate checks" on record_gate_checks for select using (org_id in (select my_org_ids()));
create policy "members add record gate checks" on record_gate_checks for insert with check (org_id in (select my_org_ids()));
create policy "members remove record gate checks" on record_gate_checks for delete using (org_id in (select my_org_ids()));
create policy "record visibility" on record_gate_checks as restrictive for select using (record_id in (select id from records));

alter table files add column record_gate_id uuid references record_stage_gates(id) on delete set null;
create index files_record_gate_idx on files (record_id, record_gate_id) where record_gate_id is not null;

create or replace function missing_record_gates(p_record uuid, p_to text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_rec records%rowtype;
  v_field text;
  v_from text;
  v_opts jsonb;
  v_from_pos int;
  v_to_pos int;
  v_res jsonb;
begin
  select * into v_rec from records where id = p_record;
  if not found then return '[]'::jsonb; end if;
  if auth.uid() is not null and v_rec.org_id not in (select my_org_ids()) then return '[]'::jsonb; end if;
  select stage_field into v_field from object_types where id = v_rec.object_type_id;
  if v_field is null then return '[]'::jsonb; end if;
  v_from := v_rec.data ->> v_field;
  if v_from is not distinct from p_to then return '[]'::jsonb; end if;
  select options into v_opts from object_fields where object_type_id = v_rec.object_type_id and key = v_field;
  select (ord - 1) into v_from_pos from jsonb_array_elements(coalesce(v_opts, '[]'::jsonb)) with ordinality as t(o, ord) where o ->> 'value' = v_from;
  select (ord - 1) into v_to_pos from jsonb_array_elements(coalesce(v_opts, '[]'::jsonb)) with ordinality as t(o, ord) where o ->> 'value' = p_to;

  select coalesce(jsonb_agg(jsonb_build_object('gate_id', g.id, 'label', g.label, 'kind', g.kind, 'direction', g.direction, 'stage_id', g.stage_value) order by g.position, g.created_at), '[]'::jsonb)
    into v_res
  from record_stage_gates g
  where g.object_type_id = v_rec.object_type_id
    and (
      (g.direction = 'leave' and g.stage_value = v_from
        and (g.target_value = p_to or (g.target_value is null and coalesce(v_to_pos, 0) > coalesce(v_from_pos, 0))))
      or (g.direction = 'enter' and g.stage_value = p_to)
    )
    and not (
      (g.kind = 'check' and exists (select 1 from record_gate_checks c where c.gate_id = g.id and c.record_id = v_rec.id))
      or (g.kind = 'file' and exists (select 1 from files f where f.record_gate_id = g.id and (f.record_id = v_rec.id or (v_rec.contact_id is not null and f.contact_id = v_rec.contact_id))))
    );
  return v_res;
end $$;
grant execute on function missing_record_gates(uuid, text) to authenticated;

create or replace function enforce_record_gates() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_field text;
  v_missing jsonb;
begin
  select stage_field into v_field from object_types where id = new.object_type_id;
  if v_field is null or (old.data ->> v_field) is not distinct from (new.data ->> v_field) then return new; end if;
  v_missing := missing_record_gates(new.id, new.data ->> v_field);
  if jsonb_array_length(v_missing) > 0 then
    raise exception 'stage_gate:%', v_missing using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger records_enforce_gates before update of data on records
  for each row execute function enforce_record_gates();

-- Pilot configuration, matched by the stage option's label (no-op where the labels don't exist).
-- "deal in drafts" → "signing date set": appraisal + principle approval ticked.
insert into record_stage_gates (org_id, object_type_id, stage_value, direction, target_value, kind, label, position)
select ot.org_id, ot.id, a.o ->> 'value', 'leave', b.o ->> 'value', k.kind, k.label, k.pos
from object_types ot
join object_fields f on f.object_type_id = ot.id and f.key = ot.stage_field
cross join lateral jsonb_array_elements(f.options) a(o)
cross join lateral jsonb_array_elements(f.options) b(o)
cross join (values ('check', 'שמאות', 0), ('check', 'אישור עקרוני', 1)) as k(kind, label, pos)
where a.o ->> 'label' = 'עסקה בטיוטות' and b.o ->> 'label' = 'נקבע מועד חתימה'
  and not exists (select 1 from record_stage_gates g where g.object_type_id = ot.id and g.stage_value = a.o ->> 'value' and g.label = k.label);
-- payment schedule → waiting for rental: IDs, meter photos, rental agreement uploaded.
insert into record_stage_gates (org_id, object_type_id, stage_value, direction, target_value, kind, label, position)
select ot.org_id, ot.id, a.o ->> 'value', 'leave', b.o ->> 'value', k.kind, k.label, k.pos
from object_types ot
join object_fields f on f.object_type_id = ot.id and f.key = ot.stage_field
cross join lateral jsonb_array_elements(f.options) a(o)
cross join lateral jsonb_array_elements(f.options) b(o)
cross join (values ('file', 'תעודות זהות', 0), ('file', 'צילומי מונים', 1), ('file', 'הסכם שכירות', 2)) as k(kind, label, pos)
where a.o ->> 'label' like 'לוח תשלומים%' and b.o ->> 'label' = 'ממתין להשכרה'
  and not exists (select 1 from record_stage_gates g where g.object_type_id = ot.id and g.stage_value = a.o ->> 'value' and g.label = k.label);
