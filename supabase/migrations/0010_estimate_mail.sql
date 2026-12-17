-- Requires 0009. Provision the SHA-256 hex digest of the server secret separately.
-- No SMTP calls or triggers. Missing configuration disables both write RPCs.
begin;

create table kenki_private.estimate_mail_config (
  singleton boolean primary key default true check (singleton),
  token_sha256 text not null check (token_sha256 ~ '^[0-9a-f]{64}$')
);
alter table kenki_private.estimate_mail_config enable row level security;
revoke all on kenki_private.estimate_mail_config from public, anon, authenticated;

-- The preview ID is single-use. Only the inquiry has a foreign key because
-- deleting a saved estimate must never remove or change past mail evidence.
create table public.estimate_mail_history (
  id uuid primary key,
  request_key uuid not null references public.repair_inquiries(request_key),
  owner_id uuid not null,
  estimate_id uuid not null,
  estimate_no text not null,
  total_with_tax integer not null,
  recipient text not null check (recipient ~ '^[^@,;<>[:space:]]+@[^@,;<>[:space:]]+$'),
  sender text not null check (sender !~ '[[:cntrl:]]'),
  subject text not null check (subject !~ '[[:cntrl:]]'),
  body text not null,
  pdf_sha256 text not null check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'sending' check (status in ('sending','accepted','failed','unknown')),
  created_at timestamptz not null,
  finished_at timestamptz,
  check ((status = 'sending') = (finished_at is null))
);
create index estimate_mail_latest on public.estimate_mail_history (request_key, created_at desc, id desc);
create unique index estimate_mail_outstanding on public.estimate_mail_history (request_key)
  where status in ('sending','unknown');
alter table public.estimate_mail_history enable row level security;
revoke all on public.estimate_mail_history from public, anon, authenticated;
grant select on public.estimate_mail_history to authenticated;
create policy read_own_estimate_mail on public.estimate_mail_history
  for select to authenticated using (
    owner_id = (select auth.uid())
    and exists (
      select 1 from public.repair_inquiries q
      where q.request_key = estimate_mail_history.request_key and q.owner_id = (select auth.uid())
    )
  );

-- Invoked only by the two private functions below. pg_catalog.sha256 avoids
-- any reliance on the schema chosen for pgcrypto by the Supabase project.
create function kenki_private.estimate_mail_user(p_token text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or nullif(p_token, '') is null or not exists (
    select 1 from kenki_private.estimate_mail_config
    where singleton and token_sha256 = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  ) then
    raise exception 'mail authorization required' using errcode = '42501';
  end if;
  return v_user;
end $$;
revoke all on function kenki_private.estimate_mail_user(text) from public, anon, authenticated;

create function kenki_private.claim_estimate_mail(p_token text, p_mail jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := kenki_private.estimate_mail_user(p_token);
  v_request uuid := (p_mail->>'request_key')::uuid;
  v_id uuid := (p_mail->>'id')::uuid;
  v_email text;
  v_estimate record;
  v_materials jsonb;
  v_foreign_material boolean;
  v_previous record;
begin
  -- Serialize even across deletion and recreation of the linked estimate.
  select q.email into v_email from public.repair_inquiries q
    where q.request_key = v_request and q.owner_id = v_user for update;
  if not found then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;

  select e.id, e.estimate_no, e.total_with_tax, e.updated_at into v_estimate
    from public.repair_estimate_links l join public.estimates e on e.id = l.estimate_id
    where l.request_key = v_request and e.id = (p_mail->>'estimate_id')::uuid
      and l.owner_id = v_user and e.user_id = v_user
    for update of e, l;
  if not found then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;

  -- Direct material edits need not bump the estimate timestamp. Lock the rows
  -- as well as the parent and compare exactly what was in the confirmed PDF.
  select coalesce(jsonb_agg(to_jsonb(m) - 'user_id' order by m.sort_order, m.id), '[]'::jsonb),
         bool_or(m.user_id <> v_user)
    into v_materials, v_foreign_material
    from (
      select id, name, quantity, unit, unit_purchase_price, line_total, sort_order, user_id
      from public.estimate_materials where estimate_id = v_estimate.id for update
    ) m;
  if v_foreign_material then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;
  if v_email is distinct from (p_mail->>'recipient')
     or v_estimate.estimate_no is distinct from (p_mail->>'estimate_no')
     or v_estimate.total_with_tax is distinct from (p_mail->>'total_with_tax')::integer
     or v_estimate.updated_at is distinct from (p_mail->>'estimate_updated_at')::timestamptz
     or v_materials is distinct from (p_mail->'materials') then
    raise exception 'preview changed' using errcode = '40001';
  end if;

  select id, owner_id, status, created_at into v_previous from public.estimate_mail_history
    where request_key = v_request
    order by created_at desc, id desc limit 1;
  if found and v_previous.owner_id <> v_user then
    raise exception 'estimate not found' using errcode = 'P0002';
  end if;
  if not (p_mail ? 'previous_id')
     or v_previous.id is distinct from (p_mail->>'previous_id')::uuid
     or v_previous.status in ('sending','unknown') then
    raise exception 'mail already claimed' using errcode = '40001';
  end if;

  insert into public.estimate_mail_history (
    id, request_key, owner_id, estimate_id, estimate_no, total_with_tax,
    recipient, sender, subject, body, pdf_sha256, created_at
  ) values (
    v_id, v_request, v_user, v_estimate.id, v_estimate.estimate_no, v_estimate.total_with_tax,
    v_email, p_mail->>'sender', p_mail->>'subject', p_mail->>'body', p_mail->>'pdf_sha256',
    greatest(clock_timestamp(), v_previous.created_at + interval '1 microsecond')
  ) on conflict do nothing;
  if not found then
    raise exception 'mail already claimed' using errcode = '40001';
  end if;
  return v_id;
end $$;

-- A deletion after the claim must not prevent recording the actual outcome.
create function kenki_private.finish_estimate_mail(p_token text, p_id uuid, p_status text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := kenki_private.estimate_mail_user(p_token);
  v_status text;
begin
  select h.status into v_status from public.estimate_mail_history h
    join public.repair_inquiries q on q.request_key = h.request_key
    where h.id = p_id and h.owner_id = v_user and q.owner_id = v_user
    for update of h, q;
  if not found then
    raise exception 'mail not found' using errcode = 'P0002';
  end if;
  if v_status <> 'sending' then
    raise exception 'mail already finished' using errcode = '40001';
  end if;
  if p_status is null or p_status not in ('accepted','failed','unknown') then
    raise exception 'invalid mail status' using errcode = '22023';
  end if;
  update public.estimate_mail_history
    set status = p_status, finished_at = greatest(clock_timestamp(), created_at)
    where id = p_id;
  return p_id;
end $$;

create function public.claim_estimate_mail(p_token text, p_mail jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.claim_estimate_mail(p_token, p_mail);
$$;
create function public.finish_estimate_mail(p_token text, p_id uuid, p_status text)
returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.finish_estimate_mail(p_token, p_id, p_status);
$$;

revoke all on function kenki_private.claim_estimate_mail(text,jsonb),
  kenki_private.finish_estimate_mail(text,uuid,text), public.claim_estimate_mail(text,jsonb),
  public.finish_estimate_mail(text,uuid,text) from public, anon, authenticated;
grant execute on function kenki_private.claim_estimate_mail(text,jsonb),
  kenki_private.finish_estimate_mail(text,uuid,text), public.claim_estimate_mail(text,jsonb),
  public.finish_estimate_mail(text,uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
