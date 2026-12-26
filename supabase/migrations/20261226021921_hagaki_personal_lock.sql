-- Existing personal rows stay in place. A shared login alone must never grant
-- direct read/write, including from older deployments or the Supabase Data API.
revoke all on public.hagaki_personal_workspaces from public, anon, authenticated;
revoke update(revision, data, updated_at) on public.hagaki_personal_workspaces from public, anon, authenticated;
drop policy hagaki_personal_select_owned on public.hagaki_personal_workspaces;
drop policy hagaki_personal_insert_owned on public.hagaki_personal_workspaces;
drop policy hagaki_personal_update_owned on public.hagaki_personal_workspaces;

create schema hagaki_private;
revoke all on schema hagaki_private from public, anon, authenticated;
-- This installation has one shared manager login. An administrator provisions
-- only the SHA-256 digest of a random 192-bit one-time code out of band.
-- Without provisioning, setup fails closed even on an empty database.
create table hagaki_private.activation (
  singleton boolean primary key check (singleton),
  code_hash bytea not null check (octet_length(code_hash) = 32)
);
create table hagaki_private.credentials (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  proof_hash bytea check (octet_length(proof_hash) = 32),
  failures integer not null default 0,
  locked_until timestamptz
);
create table hagaki_private.sessions (
  token_hash bytea primary key,
  owner_id uuid not null references hagaki_private.credentials(owner_id) on delete cascade,
  expires_at timestamptz not null,
  absolute_expiry timestamptz not null
);
create index hagaki_sessions_owner on hagaki_private.sessions(owner_id);
alter table hagaki_private.activation enable row level security;
alter table hagaki_private.credentials enable row level security;
alter table hagaki_private.sessions enable row level security;
revoke all on all tables in schema hagaki_private from public, anon, authenticated;

-- Serialize access per owner, including the rate limiter, activation and token
-- revocation. Only a digest of the server's per-user scrypt result is stored.
create function hagaki_private.access_personal(
  p_action text, p_token text, p_code text, p_proof text, p_next text, p_revision uuid, p_data jsonb
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  cred hagaki_private.credentials%rowtype;
  session_key bytea;
  issued text;
  success boolean := false;
  result jsonb;
  new_rev uuid;
begin
  if uid is null then return '{"status":401}'; end if;
  if p_action is null or p_action not in ('status','setup','unlock','change','lock','keepalive','read','save') then
    return '{"status":400}';
  end if;
  if p_action = 'status' then
    return jsonb_build_object('status',200,'setupRequired',not exists (
      select 1 from hagaki_private.credentials where owner_id = uid and proof_hash is not null
    ));
  end if;
  if p_action in ('setup','unlock') then
    insert into hagaki_private.credentials(owner_id) values (uid) on conflict do nothing;
  end if;
  select * into cred from hagaki_private.credentials where owner_id = uid for update;
  if not found then return '{"status":423}'; end if;

  if p_action not in ('setup','unlock') then
    if p_token is null or p_token !~ '^[a-f0-9]{64}$' then return '{"status":423}'; end if;
    session_key := sha256(convert_to(p_token,'UTF8'));
    if p_action = 'lock' then
      delete from hagaki_private.sessions where owner_id = uid and token_hash = session_key;
      return '{"status":200,"ok":true}';
    end if;
    update hagaki_private.sessions
       set expires_at = least(clock_timestamp() + interval '10 minutes', absolute_expiry)
     where owner_id = uid and token_hash = session_key and expires_at > clock_timestamp()
       and absolute_expiry > clock_timestamp();
    if not found then return '{"status":423}'; end if;
    if p_action = 'keepalive' then return '{"status":200,"ok":true}'; end if;
  end if;

  if p_action in ('setup','unlock','change') then
    if p_action = 'setup' and cred.proof_hash is not null then return '{"status":409}'; end if;
    if cred.locked_until > clock_timestamp() then return '{"status":429}'; end if;
    if p_action in ('setup','change') and (p_next is null or p_next !~ '^[a-f0-9]{64}$') then
      return '{"status":400}';
    end if;
    if p_action = 'setup' then
      -- A single transaction consumes the activation code and sets the proof.
      if p_code ~ '^[A-Za-z0-9_-]{32}$' then
        delete from hagaki_private.activation where singleton and code_hash = sha256(convert_to(p_code,'UTF8'));
        success := found;
      end if;
    else
      success := p_proof ~ '^[a-f0-9]{64}$' and cred.proof_hash = sha256(convert_to(p_proof,'UTF8'));
    end if;
    if success is not true then
      -- Return a normal result so the unsuccessful attempt is committed.
      update hagaki_private.credentials set
        failures = case when failures >= 4 then 0 else failures + 1 end,
        locked_until = case when failures >= 4 then clock_timestamp() + interval '15 minutes' end
        where owner_id = uid;
      return '{"status":403}';
    end if;
    update hagaki_private.credentials
      set failures = 0, locked_until = null,
          proof_hash = case when p_action = 'unlock' then proof_hash else sha256(convert_to(p_next,'UTF8')) end
      where owner_id = uid;
    delete from hagaki_private.sessions where owner_id = uid
      and (p_action <> 'unlock' or expires_at <= clock_timestamp());
    issued := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into hagaki_private.sessions(token_hash,owner_id,expires_at,absolute_expiry)
      values(sha256(convert_to(issued,'UTF8')),uid,clock_timestamp()+interval '10 minutes',clock_timestamp()+interval '8 hours');
    return jsonb_build_object('status',200,'token',issued);
  end if;

  if p_action = 'read' then
    select jsonb_build_object('status',200,'revision',revision,'data',data)
      into result from public.hagaki_personal_workspaces where owner_id = uid;
    return coalesce(result,'{"status":200,"revision":null,"data":null}'::jsonb);
  end if;
  if p_action = 'save' and p_data is not null then
    if p_revision is null then
      insert into public.hagaki_personal_workspaces(owner_id,data) values (uid,p_data)
        on conflict do nothing returning revision into new_rev;
    else
      update public.hagaki_personal_workspaces set data = p_data, revision = gen_random_uuid(), updated_at = now()
        where owner_id = uid and revision = p_revision returning revision into new_rev;
    end if;
    if new_rev is null then return '{"status":409}'; end if;
    return jsonb_build_object('status',200,'revision',new_rev);
  end if;
  return '{"status":400}';
end
$$;
revoke all on function hagaki_private.access_personal(text,text,text,text,text,uuid,jsonb) from public, anon, authenticated;
grant usage on schema hagaki_private to authenticated;
grant execute on function hagaki_private.access_personal(text,text,text,text,text,uuid,jsonb) to authenticated;

-- The exposed endpoint has no elevated privileges. It cannot read any table.
create function public.hagaki_personal_access(
  p_action text, p_token text default null, p_code text default null,
  p_proof text default null, p_next text default null, p_revision uuid default null, p_data jsonb default null
) returns jsonb language sql volatile security invoker set search_path = '' as $$
  select hagaki_private.access_personal(p_action,p_token,p_code,p_proof,p_next,p_revision,p_data)
$$;
revoke all on function public.hagaki_personal_access(text,text,text,text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.hagaki_personal_access(text,text,text,text,text,uuid,jsonb) to authenticated;
