-- One public steel price (JPY/kg). NULL follows the public sample's defaults.
-- This table never contains an estimate, a customer or a draft.
create table public.head_public_rate (
  id boolean primary key default true check (id),
  price integer check (price between 1 and 10000),
  revision uuid not null default gen_random_uuid()
);
alter table public.head_public_rate enable row level security;
revoke all on public.head_public_rate from public, anon, authenticated;
insert into public.head_public_rate default values;

create schema head_rate_private;
revoke all on schema head_rate_private from public, anon, authenticated;

-- Signed claims alone can outlive a deleted, banned or renamed account.
-- The policy can ask about the current user only, never another user's details.
create function head_rate_private.can_publish() returns boolean
language sql stable security definer set search_path = '' as $$
  select (auth.jwt() ->> 'is_anonymous') = 'false'
     and lower(auth.jwt() ->> 'email') = 'admin@tannai-estimate.local'
     and exists (
       select 1 from auth.users u
        where u.id = auth.uid()
          and lower(u.email) = 'admin@tannai-estimate.local'
          and u.email_confirmed_at is not null and u.is_anonymous is false
          and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
     );
$$;
revoke all on function head_rate_private.can_publish() from public, anon, authenticated;
grant execute on function head_rate_private.can_publish() to authenticated;

create function head_rate_private.refresh_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := gen_random_uuid();
  return new;
end;
$$;
revoke all on function head_rate_private.refresh_revision() from public, anon, authenticated;
create trigger head_rate_revision before update on public.head_public_rate
  for each row execute function head_rate_private.refresh_revision();

grant select (id, price, revision) on public.head_public_rate to anon, authenticated;
grant update (price) on public.head_public_rate to authenticated;
create policy read_public_rate on public.head_public_rate
  for select to anon, authenticated using (true);
create policy publish_head_rate on public.head_public_rate
  for update to authenticated using ((select head_rate_private.can_publish()))
  with check ((select head_rate_private.can_publish()));
