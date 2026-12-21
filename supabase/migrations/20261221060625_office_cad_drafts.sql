-- Drafts use the authenticated office account. No change to issued estimates.
create table public.office_cad_drafts (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('head', 'cad', 'estimate')),
  title text not null check (length(btrim(title)) between 1 and 100 and title !~ '[[:cntrl:]]'),
  revision uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  source_id uuid,
  geometry text,
  data jsonb not null,
  primary key (owner_id, id),
  -- The target must be a head estimate owned by the same signed-in user.
  source_kind text generated always as ('head'::text) stored,
  unique (owner_id, kind, id),
  foreign key (owner_id, source_kind, source_id)
    references public.office_cad_drafts (owner_id, kind, id),
  check (kind = 'cad' or (source_id is null and geometry is null)),
  check (geometry is null or (length(geometry) <= 160 and
    geometry ~ '^[0-9]+([.][0-9]+)?(,[0-9]+([.][0-9]+)?)+$')),
  constraint office_cad_document check (
    octet_length(data::text) <= 4500000 and
    jsonb_typeof(data) = 'object' and
    case when kind = 'head' then
      (data ->> 'format') is not distinct from 'tannai-head-estimate'
      and (data -> 'version') is not distinct from '1'::jsonb
      and jsonb_typeof(data -> 'values') is not distinct from 'object'
      and jsonb_typeof(data -> 'edits') is not distinct from 'array'
      and jsonb_typeof(data -> 'removed') is not distinct from 'array'
    when kind = 'estimate' then
      (data ->> 'format') is not distinct from 'office-estimate-1'
      and (data #> '{form,id}') is not distinct from 'null'::jsonb
      and jsonb_typeof(data #> '{form,title}') is not distinct from 'string'
      and jsonb_typeof(data #> '{form,materials}') is not distinct from 'array'
      and jsonb_array_length(data #> '{form,materials}') <= 500
      and octet_length(data::text) < 300000
    else
      (data #> '{project,version}') is not distinct from '1'::jsonb
      and jsonb_typeof(data #> '{project,commands}') is not distinct from 'string'
      and jsonb_typeof(data -> 'steps') is not distinct from 'array'
    end
  )
);
create index office_cad_recent on public.office_cad_drafts (owner_id, updated_at desc, id);
create index office_cad_source on public.office_cad_drafts (owner_id, source_kind, source_id);

alter table public.office_cad_drafts enable row level security;
revoke all on public.office_cad_drafts from public, anon, authenticated;
grant select on public.office_cad_drafts to authenticated;
grant insert (owner_id, id, kind, title, revision, updated_at, source_id, geometry, data)
  on public.office_cad_drafts to authenticated;
grant update (title, revision, updated_at, source_id, geometry, data)
  on public.office_cad_drafts to authenticated;

-- Use signed, top-level claims only. Missing claims fail closed.
create policy office_cad_account on public.office_cad_drafts as restrictive
  for all to authenticated using (
    (select lower(auth.jwt() ->> 'email')) = 'admin@tannai-estimate.local'
    and (select auth.jwt() ->> 'is_anonymous') = 'false'
  );
create policy office_cad_select on public.office_cad_drafts
  for select to authenticated using (owner_id = (select auth.uid()));
create policy office_cad_insert on public.office_cad_drafts
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy office_cad_update on public.office_cad_drafts
  for update to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
