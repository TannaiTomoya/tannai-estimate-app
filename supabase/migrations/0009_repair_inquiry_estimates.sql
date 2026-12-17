-- Prerequisites: 0008 and the company site's 20261217_kenki_quote.sql.
-- This migration adds a link only. Deleting an estimate releases its inquiry.
begin;

create table public.repair_estimate_links (
  request_key uuid primary key references public.repair_inquiries(request_key),
  estimate_id uuid not null unique references public.estimates(id) on delete cascade,
  owner_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.repair_estimate_links enable row level security;
revoke all on public.repair_estimate_links from public, anon, authenticated;
grant select on public.repair_estimate_links to authenticated;
create policy read_own_repair_links on public.repair_estimate_links
  for select to authenticated using (
    owner_id = (select auth.uid())
    and exists (select 1 from public.repair_inquiries q where q.request_key = repair_estimate_links.request_key)
    and exists (select 1 from public.estimates e where e.id = repair_estimate_links.estimate_id)
  );

-- Intersect the existing child-owner rules with the parent's RLS on every write/read.
create policy material_parent_owner on public.estimate_materials as restrictive
  for all to authenticated using (
    exists (select 1 from public.estimates e where e.id = estimate_materials.estimate_id and e.user_id = (select auth.uid()))
  );
create policy result_parent_owner on public.estimate_results as restrictive
  for all to authenticated using (
    exists (select 1 from public.estimates e where e.id = estimate_results.estimate_id and e.user_id = (select auth.uid()))
  );

-- Only this private entry point may insert a link. The caller can't supply a
-- target estimate id. Lock the inquiry before allocating an estimate number.
create function kenki_private.create_inquiry_estimate(
  p_request_key uuid, p_estimate jsonb, p_materials jsonb, p_confirmed boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_id uuid;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  perform 1 from public.repair_inquiries
    where request_key = p_request_key and owner_id = v_user for update;
  if not found then
    raise exception 'inquiry not found' using errcode = 'P0002';
  end if;
  if p_confirmed is not true
     or coalesce((p_estimate->>'labor_cost')::integer, 0) <= 0
     or coalesce((p_estimate->>'total_with_tax')::integer, 0) <= 0 then
    raise exception 'confirm estimate amount' using errcode = '22023';
  end if;

  select l.estimate_id into v_id from public.repair_estimate_links l
    join public.estimates e on e.id = l.estimate_id and e.user_id = v_user
    where l.request_key = p_request_key and l.owner_id = v_user;
  if found then return v_id; end if;
  if exists (select 1 from public.repair_estimate_links where request_key = p_request_key) then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;

  v_id := public.save_estimate(null::uuid, p_estimate - 'user_id' - 'id', p_materials);
  insert into public.repair_estimate_links(request_key, estimate_id, owner_id)
    select p_request_key, e.id, v_user from public.estimates e
      where e.id = v_id and e.user_id = v_user;
  if not found then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;
  return v_id;
end $$;

create function public.save_inquiry_estimate(
  p_request_key uuid, p_estimate jsonb, p_materials jsonb, p_confirmed boolean
) returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.create_inquiry_estimate(p_request_key, p_estimate, p_materials, p_confirmed);
$$;

revoke all on function kenki_private.create_inquiry_estimate(uuid,jsonb,jsonb,boolean) from public, anon, authenticated;
revoke all on function public.save_inquiry_estimate(uuid,jsonb,jsonb,boolean) from public, anon, authenticated;
grant execute on function kenki_private.create_inquiry_estimate(uuid,jsonb,jsonb,boolean) to authenticated;
grant execute on function public.save_inquiry_estimate(uuid,jsonb,jsonb,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
