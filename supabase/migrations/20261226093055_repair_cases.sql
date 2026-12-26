-- 電話・来店だけ。会社サイトの原票やメール送信の関連表には書き込まない。
begin;

create table public.repair_cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  intake_token uuid not null,
  case_no text not null,
  received_at timestamptz not null default now(),
  channel text not null check (channel in ('phone','visit')),
  source text not null check (source in ('referral','repeat','search','other','unknown')),
  customer text not null check (length(btrim(customer)) between 1 and 100),
  contact text not null check (length(btrim(contact)) between 1 and 120),
  machine text not null check (length(btrim(machine)) between 1 and 100),
  symptom text not null check (length(btrim(symptom)) between 1 and 800),
  handler text not null check (length(btrim(handler)) between 1 and 50),
  use_by text check (length(use_by)<=100),
  reply_by timestamptz,
  promised_at timestamptz not null,
  next_at timestamptz,
  estimate_id uuid unique references public.estimates(id) on delete set null,
  estimate_no text,
  issued_at timestamptz,
  presented_at timestamptz,
  presented_amount integer,
  decided_at timestamptz,
  state text not null default 'open'
    check (state in ('open','draft','presented','won','lost','declined','done')),
  events jsonb not null default '[]'::jsonb,
  version integer not null default 0,
  unique (owner_id,intake_token), unique (owner_id,case_no)
);
create index repair_cases_month on public.repair_cases(owner_id,received_at desc,id);
alter table public.repair_cases enable row level security;
revoke all on public.repair_cases from public,anon,authenticated;
grant select on public.repair_cases to authenticated;
create policy read_my_cases on public.repair_cases for select to authenticated
  using (owner_id = (select auth.uid()) and
    (estimate_id is null or exists (select 1 from public.estimates e
      where e.id=repair_cases.estimate_id and e.user_id=(select auth.uid()))));

-- 未完の案件は見積削除と同時に古い画面を無効化。確定済みの履歴はそのまま。
create function kenki_private.invalidate_case_view() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  return new;
end $$;
revoke all on function kenki_private.invalidate_case_view() from public,anon,authenticated;
create trigger invalidate_case_view before update of estimate_id on public.repair_cases
for each row when (old.estimate_id is not null and new.estimate_id is null
  and old.state in ('draft','presented','won'))
execute function kenki_private.invalidate_case_view();

-- 同じ画面からの再送は同一の受付に戻す。別の原票への上書きはしない。
create function kenki_private.open_repair_case(p_token uuid,p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  k uuid := gen_random_uuid();
  t timestamptz := (p_data->>'next_at')::timestamptz;
begin
  if u is null then raise exception 'login' using errcode='42501'; end if;
  if p_token is null or jsonb_typeof(p_data) is distinct from 'object'
    or p_data - array['channel','source','customer','contact','machine','symptom','handler','use_by','reply_by','next_at'] <> '{}'::jsonb
    or not isfinite(t) or not isfinite((p_data->>'reply_by')::timestamptz)
    then raise exception 'invalid case' using errcode='22023'; end if;
  insert into public.repair_cases(id,owner_id,intake_token,case_no,channel,source,
    customer,contact,machine,symptom,handler,use_by,reply_by,promised_at,next_at)
  values (k,u,p_token,'R-'||to_char(now() at time zone 'Asia/Tokyo','YYMMDD')||'-'||upper(left(k::text,8)),
    p_data->>'channel',p_data->>'source',btrim(p_data->>'customer'),btrim(p_data->>'contact'),
    btrim(p_data->>'machine'),btrim(p_data->>'symptom'),btrim(p_data->>'handler'),
    p_data->>'use_by',(p_data->>'reply_by')::timestamptz,t,t)
  on conflict(owner_id,intake_token) do nothing;
  select id into strict k from public.repair_cases where owner_id=u and intake_token=p_token;
  return k;
end $$;

-- 対象の行を確保してから既存の保存関数を1回だけ呼ぶ。関連付け先のIDは受け付けない。
create function kenki_private.save_case_estimate(p_case uuid,p_estimate jsonb,p_materials jsonb,p_confirmed boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  c public.repair_cases%rowtype;
  e public.estimates%rowtype;
  k uuid;
begin
  if u is null then raise exception 'login' using errcode='42501'; end if;
  select * into c from public.repair_cases where id=p_case and owner_id=u for update;
  if not found then raise exception 'missing' using errcode='P0002'; end if;
  if p_confirmed is not true or jsonb_typeof(p_estimate) is distinct from 'object'
    or p_estimate ?| array['id','user_id','owner_id','estimate_id','request_key']
    or coalesce(p_estimate->>'status','draft') <> 'draft'
    or coalesce((p_estimate->>'labor_cost')::int,0)<=0
    or coalesce((p_estimate->>'total_with_tax')::int,0)<=0
    then raise exception 'confirm amount' using errcode='22023'; end if;
  if c.estimate_id is not null then
    perform 1 from public.estimates where id=c.estimate_id and user_id=u;
    if not found then raise exception 'missing' using errcode='P0002'; end if;
    return c.estimate_id;
  end if;
  if c.issued_at is not null or c.state <> 'open' then
    raise exception 'already handled' using errcode='P0001';
  end if;
  k := public.save_estimate(null::uuid,p_estimate,p_materials);
  select * into strict e from public.estimates where id=k and user_id=u;
  update public.repair_cases set estimate_id=k,estimate_no=e.estimate_no,issued_at=now(),
    state='draft',version=version+1 where id=c.id and owner_id=u;
  return k;
end $$;

-- 現在の表示内容と版が一致したときだけ履歴を追記。宛先や受注を自動推測しない。
create function kenki_private.record_case_step(p_case uuid,p_version integer,p_step text,p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  u uuid := auth.uid();
  c public.repair_cases%rowtype;
  e public.estimates%rowtype;
  deadline timestamptz;
  entry jsonb;
begin
  if u is null then raise exception 'login' using errcode='42501'; end if;
  select * into c from public.repair_cases where id=p_case and owner_id=u for update;
  if not found then raise exception 'missing' using errcode='P0002'; end if;
  if c.estimate_id is not null then
    perform 1 from public.estimates where id=c.estimate_id and user_id=u for update;
    if not found then raise exception 'missing' using errcode='P0002'; end if;
  end if;
  if c.version is distinct from p_version then raise exception 'stale' using errcode='P0001'; end if;
  if jsonb_typeof(p_data) is distinct from 'object'
    or p_data - array['note','next_at','recipient','confirmed','amount'] <> '{}'::jsonb
    or length(p_data->>'note')>500 or length(p_data->>'recipient')>100
    then raise exception 'invalid step' using errcode='22023'; end if;
  deadline := (p_data->>'next_at')::timestamptz;
  if not isfinite(deadline) then raise exception 'invalid time' using errcode='22023'; end if;
  entry := jsonb_build_object('step',p_step,'at',now(),'note',p_data->>'note','next_at',deadline);
  if p_step in ('contacted','missed') and c.state in ('open','draft','presented') then
    if p_step='missed' and deadline is null then raise exception 'next required' using errcode='22023'; end if;
    c.next_at := deadline;
  elsif p_step='presented' and c.state in ('draft','presented') then
    select * into e from public.estimates where id=c.estimate_id and user_id=u for update;
    if not found or e.total_with_tax<=0 or e.total_with_tax is distinct from (p_data->>'amount')::int
      or p_data->'confirmed' is distinct from 'true'::jsonb
      or nullif(btrim(p_data->>'recipient'),'') is null then
      raise exception 'confirm recipient and amount' using errcode='22023';
    end if;
    c.presented_at := coalesce(c.presented_at,now());
    c.presented_amount := e.total_with_tax;
    c.state := 'presented';
    c.next_at := deadline;
    entry := entry || jsonb_build_object('recipient',btrim(p_data->>'recipient'),
      'amount',e.total_with_tax,'estimate_no',e.estimate_no,'estimate_version',e.updated_at);
  elsif (c.state='presented' and p_step in ('won','lost'))
    or (c.state in ('open','draft','presented') and p_step='declined') then
    if p_step='won' and c.estimate_id is not null then
      select * into e from public.estimates where id=c.estimate_id and user_id=u for update;
      if not found or e.total_with_tax is distinct from c.presented_amount then
        raise exception 'present latest price first' using errcode='P0001';
      end if;
    end if;
    c.state := p_step;
    c.decided_at := now();
    c.next_at := null;
  elsif c.state='won' and p_step='done' then
    c.state := 'done';
  else
    raise exception 'invalid transition' using errcode='P0001';
  end if;
  update public.repair_cases set state=c.state,next_at=c.next_at,presented_at=c.presented_at,
    presented_amount=c.presented_amount,decided_at=c.decided_at,
    events=events||jsonb_build_array(entry),version=version+1
    where id=c.id and owner_id=u;
  if p_step in ('presented','won','lost','declined','done') and c.estimate_id is not null then
    update public.estimates set status=case when c.state='declined' then 'lost' else c.state end
      where id=c.estimate_id and user_id=u and status is distinct from
        case when c.state='declined' then 'lost' else c.state end;
  end if;
  return c.id;
end $$;

-- 既存の見積編集からは、電話・来店分の提示・受注だけを単独で書き換えない。
create function kenki_private.check_case_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists(select 1 from public.repair_cases c where c.estimate_id=old.id and
    (new.id<>old.id or new.user_id<>c.owner_id or
     new.status is distinct from case when c.state='declined' then 'lost' else c.state end))
    then raise exception 'use reception for status' using errcode='P0001'; end if;
  return new;
end $$;
revoke all on function kenki_private.check_case_status() from public,anon,authenticated;
create trigger case_status_guard before update of id,user_id,status on public.estimates
for each row execute function kenki_private.check_case_status();

-- 既存のHP受付と同じく、公開APIは呼出元の権限で動かし、更新本体だけを非公開スキーマに置く。
create function public.open_repair_case(p_token uuid,p_data jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.open_repair_case(p_token,p_data);
$$;
create function public.save_case_estimate(p_case uuid,p_estimate jsonb,p_materials jsonb,p_confirmed boolean)
returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.save_case_estimate(p_case,p_estimate,p_materials,p_confirmed);
$$;
create function public.record_case_step(p_case uuid,p_version integer,p_step text,p_data jsonb)
returns uuid language sql security invoker set search_path = '' as $$
  select kenki_private.record_case_step(p_case,p_version,p_step,p_data);
$$;

revoke all on function kenki_private.open_repair_case(uuid,jsonb),
  kenki_private.save_case_estimate(uuid,jsonb,jsonb,boolean),
  kenki_private.record_case_step(uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function kenki_private.open_repair_case(uuid,jsonb),
  kenki_private.save_case_estimate(uuid,jsonb,jsonb,boolean),
  kenki_private.record_case_step(uuid,integer,text,jsonb) to authenticated;
revoke all on function public.open_repair_case(uuid,jsonb),
  public.save_case_estimate(uuid,jsonb,jsonb,boolean),
  public.record_case_step(uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.open_repair_case(uuid,jsonb),
  public.save_case_estimate(uuid,jsonb,jsonb,boolean),
  public.record_case_step(uuid,integer,text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
