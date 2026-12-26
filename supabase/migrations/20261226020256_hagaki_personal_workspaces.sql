-- Private, per-account postcard data. No copies or references to company drafts.
create table public.hagaki_personal_workspaces (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  revision uuid not null default gen_random_uuid(),
  data jsonb not null,
  updated_at timestamptz not null default now(),
  constraint hagaki_personal_document check (
    jsonb_typeof(data) = 'object'
    and (data ->> 'format') is not distinct from 'HagakiBiyori-1'
    and (data ->> 'workspace') is not distinct from 'personal'
    and (data -> 'business') is not distinct from 'false'::jsonb
    and (not (data ? 'excluded') or data -> 'excluded' = '[]'::jsonb)
    and jsonb_typeof(data -> 'book') is not distinct from 'array'
    and jsonb_array_length(data -> 'book') between 1 and 3000
    and not jsonb_path_exists(data, '$.book[*].syncKey')
    and not jsonb_path_exists(data, '$.book[*] ? (@.source == "Supabase・見積もり")')
    and jsonb_typeof(data -> 'cards') is not distinct from 'array'
    and jsonb_array_length(data -> 'cards') between 1 and 60
    and octet_length(data::text) <= 4500000
  )
);
alter table public.hagaki_personal_workspaces enable row level security;
revoke all on public.hagaki_personal_workspaces from public, anon, authenticated;
grant select, insert on public.hagaki_personal_workspaces to authenticated;
grant update(revision, data, updated_at) on public.hagaki_personal_workspaces to authenticated;
create policy hagaki_personal_select_owned on public.hagaki_personal_workspaces for select
  to authenticated using (owner_id = (select auth.uid()));
create policy hagaki_personal_insert_owned on public.hagaki_personal_workspaces for insert
  to authenticated with check (owner_id = (select auth.uid()));
create policy hagaki_personal_update_owned on public.hagaki_personal_workspaces for update
  to authenticated using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
