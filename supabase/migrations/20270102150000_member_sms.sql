-- 회원 문자.
--
-- 웹 회원은 휴대폰 알림을 받지 못해서, 소개나 만남 요청이 와도 화면을 열기 전에는 모른다.
-- 놓치면 안 되는 세 순간(새 소개나 프로필의 도착·만남 요청·참석 확인)만 문자로 한 번 알린다.
--
-- 두 가지가 모두 켜져야 나간다.
--   1) 운영자 스위치 — 꺼진 채로 배포된다. 꺼져 있으면 행을 만들지 않는다.
--   2) 회원의 선택 동의 — 기본은 받지 않음. 운영자가 켠 동안에만 환경설정에 보인다.
-- 번호와 본문은 여기에 저장하지 않는다. 번호는 보내는 순간 회원 정보에서 읽고, 문구는 코드에 있다.

create table public.member_sms_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  enabled_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.member_sms_settings(id) values(true);

create table public.member_sms_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  allowed boolean not null,
  version text not null,
  updated_at timestamptz not null default now()
);
create table public.member_sms_preference_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  allowed boolean not null,
  version text not null,
  occurred_at timestamptz not null default now()
);
create index member_sms_preference_events_user on public.member_sms_preference_events(user_id);

create table public.member_sms (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('intro_delivered','candidates_refilled','meeting_requested',
                                     'meeting_checkin_reminder','meeting_checkin_final')),
  state text not null default 'pending' check (state in
    ('pending','running','submitted','failed','unknown','skipped','expired')),
  attempts smallint not null default 0,
  not_before timestamptz not null default now(),
  expires_at timestamptz not null,
  lease_token uuid,
  lease_until timestamptz,
  claimed_at timestamptz,
  finished_at timestamptz,
  provider_ref text check (char_length(provider_ref)<=80),
  error_code text check (char_length(error_code)<=80),
  created_at timestamptz not null default now()
);
create index member_sms_due on public.member_sms(not_before,created_at) where state in ('pending','running');
create index member_sms_user_recent on public.member_sms(user_id,created_at desc);
create index member_sms_recent on public.member_sms(created_at desc);

alter table public.member_sms_settings enable row level security;
alter table public.member_sms_preferences enable row level security;
alter table public.member_sms_preference_events enable row level security;
alter table public.member_sms enable row level security;
revoke all on public.member_sms_settings,public.member_sms_preferences,
  public.member_sms_preference_events,public.member_sms from public,anon,authenticated;

-- ═══════════════════ 회원의 선택 ═══════════════════

create function public.my_sms_preference() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode='28000'; end if;
  return jsonb_build_object(
    'available',exists(select 1 from public.member_sms_settings where enabled)
      and exists(select 1 from public.profiles where id=auth.uid() and account_state='active'
        and phone is not null and phone_verified_at is not null),
    'allowed',coalesce((select allowed from public.member_sms_preferences where user_id=auth.uid()),false));
end $$;
revoke all on function public.my_sms_preference() from public,anon;
grant execute on function public.my_sms_preference() to authenticated;

-- 동의는 문자가 켜져 있을 때만 받는다. 철회는 언제나 된다.
create function public.set_my_sms_preference(p_allowed boolean,p_version text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.profiles where id=auth.uid() and account_state='active') then
    raise exception 'active account required' using errcode='42501'; end if;
  if p_allowed is null or p_version is distinct from 'member-sms-v1' then
    raise exception 'explicit consent version required' using errcode='22023'; end if;
  if p_allowed and not (public.my_sms_preference()->>'available')::boolean then
    raise exception 'member sms is off' using errcode='PT409'; end if;
  insert into public.member_sms_preferences(user_id,allowed,version) values(auth.uid(),p_allowed,p_version)
    on conflict(user_id) do update set allowed=excluded.allowed,version=excluded.version,updated_at=now();
  insert into public.member_sms_preference_events(user_id,allowed,version) values(auth.uid(),p_allowed,p_version);
  if not p_allowed then
    update public.member_sms set state='skipped',error_code='member_off',finished_at=now()
      where user_id=auth.uid() and state='pending';
  end if;
  return p_allowed;
end $$;
revoke all on function public.set_my_sms_preference(boolean,text) from public,anon;
grant execute on function public.set_my_sms_preference(boolean,text) to authenticated;

create or replace function public.erase_contact_preference_on_withdrawal()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.account_state='withdrawn' and old.account_state<>'withdrawn' then
    delete from public.member_contact_preferences where user_id=new.id;
    delete from public.member_contact_preference_events where user_id=new.id;
    delete from public.member_sms_preferences where user_id=new.id;
    delete from public.member_sms_preference_events where user_id=new.id;
    delete from public.member_sms where user_id=new.id;
  end if;
  return new;
end $$;

-- ═══════════════════ 쌓기와 깨우기 ═══════════════════

/*
  아직 읽지 않았고 지금도 유효한 소식인지는 운영자 「전할 소식」과 같은 기준(member_news_items)을 쓴다.
  앱 알림이 이미 나갔거나 운영자가 직접 전한 소식은 거기서 빠진다.
  화면을 보고 있던 회원에게 겹쳐 보내지 않게 2분을 두고, 밤에 생긴 일은 아침 8시에 보낸다.
  소개 도착(남성)과 새 프로필(여성)은 20시간에 한 건까지다.
*/
create function public.enqueue_member_sms(p_at timestamptz) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_local time:=(p_at at time zone 'Asia/Seoul')::time; v_since timestamptz; v_count integer;
begin
  select enabled_at into v_since from public.member_sms_settings where enabled;
  if v_since is null or v_local<'08:00' or v_local>='21:00' then return 0; end if;
  insert into public.member_sms(notification_id,user_id,kind,not_before,expires_at)
  select x.id,x.user_id,x.kind,x.created_at+interval '2 minutes',x.expires_at
    from (
      select n.id,n.user_id,n.kind::text as kind,n.created_at,
             least(n.created_at+interval '24 hours',coalesce(n.due_at,'infinity')) as expires_at,
             n.kind::text in ('intro_delivered','candidates_refilled') as intro,
             row_number() over (partition by n.user_id,
               n.kind::text in ('intro_delivered','candidates_refilled') order by n.created_at desc,n.id) as latest
        from public.member_news_items() n
        join public.member_sms_preferences s on s.user_id=n.user_id and s.allowed and n.created_at>=s.updated_at
        join public.profiles p on p.id=n.user_id and p.phone is not null and p.phone_verified_at is not null
       where n.kind::text in ('intro_delivered','candidates_refilled','meeting_requested',
                              'meeting_checkin_reminder','meeting_checkin_final')
         and n.created_at>=v_since and n.created_at>p_at-interval '24 hours'
    ) x
   where x.expires_at>p_at
     and (not x.intro or (x.latest=1 and not exists(select 1 from public.member_sms o
       where o.user_id=x.user_id and o.kind in ('intro_delivered','candidates_refilled')
         and o.created_at>p_at-interval '20 hours' and o.state not in ('failed','skipped','expired'))))
  on conflict (notification_id) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.enqueue_member_sms(timestamptz) from public,anon,authenticated;

create function public.member_sms_tick() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_url text; v_key text; v_local time:=(now() at time zone 'Asia/Seoul')::time;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('member-sms-tick',0)) then return; end if;
  if v_local>='04:00' and v_local<'04:05' then
    begin
      delete from public.member_sms where created_at<now()-interval '90 days';
      delete from cron.job_run_details d using cron.job j
        where j.jobid=d.jobid and j.jobname='member_sms_5m' and d.end_time<now()-interval '7 days';
    exception when others then raise warning 'member_sms_tick cleanup failed: %', sqlstate;
    end;
  end if;
  -- 결과를 못 받은 발송은 이미 접수됐을 수 있어 다시 보내지 않는다.
  update public.member_sms set state='unknown',error_code='lease_expired',
    lease_token=null,lease_until=null,finished_at=now()
    where state='running' and lease_until<now();
  update public.member_sms set state='expired',finished_at=now()
    where state='pending' and expires_at<=now();
  if not exists(select 1 from public.member_sms_settings where enabled) then return; end if;
  perform public.enqueue_member_sms(now());
  if v_local<'08:00' or v_local>='21:00' then return; end if;
  if not exists(select 1 from public.member_sms where state='pending' and not_before<=now()) then return; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name='edge_function_base_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name='service_role_key';
  if v_url is null or v_key is null then
    raise warning 'member_sms_tick: vault secrets missing';
    return;
  end if;
  perform net.http_post(
    url:=regexp_replace(v_url,'(/functions/v1)?/*$','')||'/functions/v1/send-member-sms',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body:='{}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function public.member_sms_tick() from public,anon,authenticated;
grant execute on function public.member_sms_tick() to service_role;

-- ═══════════════════ 발송 워커 ═══════════════════

/*
  보내기 직전에 다시 본다. 그사이 읽었거나, 끝난 일이거나, 회원이 껐으면 건너뛴다.
  하루 200건, 회원 한 명에게 하루 4건이 상한이다.
*/
create function public.claim_member_sms(p_limit integer default 10)
returns table(id uuid,kind text,phone text,lease_token uuid)
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.member_sms; v_used integer; v_taken integer:=0; v_live uuid[]; v_phone text; v_skip text;
  v_day timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'worker only' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 20 then
    raise exception 'invalid limit' using errcode='22023'; end if;
  if not exists(select 1 from public.member_sms_settings where enabled) then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('member-sms-claim',0));
  select coalesce(sum(s.attempts),0) into v_used from public.member_sms s where s.claimed_at>=v_day;
  select coalesce(array_agg(n.id),'{}') into v_live from public.member_news_items() n;

  for r in select * from public.member_sms s
    where s.state='pending' and s.not_before<=now() and s.expires_at>now()
    -- 기한이 있는 요청과 참석 확인을 먼저 보낸다.
    order by (s.kind in ('intro_delivered','candidates_refilled')),s.created_at,s.id
    for update skip locked
  loop
    exit when v_taken>=p_limit or v_used>=200;
    v_phone:=null;
    select p.phone into v_phone from public.profiles p
      where p.id=r.user_id and p.account_state='active' and p.phone_verified_at is not null;
    v_skip:=case
      when not exists(select 1 from public.member_sms_preferences c where c.user_id=r.user_id and c.allowed) then 'member_off'
      when v_phone is null then 'no_phone'
      when not r.notification_id=any(v_live) then 'already_handled'
      when (select coalesce(sum(s.attempts),0) from public.member_sms s
             where s.user_id=r.user_id and s.claimed_at>=v_day)>=4 then 'daily_limit' end;
    if v_skip is not null then
      update public.member_sms s set state='skipped',error_code=v_skip,finished_at=now() where s.id=r.id;
      continue;
    end if;
    update public.member_sms s set state='running',attempts=s.attempts+1,claimed_at=now(),
      lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes'
      where s.id=r.id returning s.lease_token into r.lease_token;
    v_taken:=v_taken+1; v_used:=v_used+1;
    id:=r.id; kind:=r.kind; phone:=v_phone; lease_token:=r.lease_token;
    return next;
  end loop;
end $$;
revoke all on function public.claim_member_sms(integer) from public,anon,authenticated;
grant execute on function public.claim_member_sms(integer) to service_role;

-- 공급자가 분명히 거절한 일시적 오류(p_retryable)만 두 번 더 시도한다.
create function public.finish_member_sms(p_id uuid,p_lease_token uuid,p_state text,
  p_error_code text default null,p_provider_ref text default null,p_retryable boolean default false)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_retry boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'worker only' using errcode='42501'; end if;
  if p_state is null or p_state not in ('submitted','failed','unknown') then
    raise exception 'invalid result' using errcode='22023'; end if;
  select p_state='failed' and p_retryable and attempts<3 into v_retry from public.member_sms
    where id=p_id and state='running' and lease_token=p_lease_token for update;
  if not found then return false; end if;
  update public.member_sms set
    state=case when v_retry then 'pending' else p_state end,
    not_before=case when v_retry then now()+make_interval(mins=>5*attempts) else not_before end,
    error_code=left(nullif(p_error_code,''),80),provider_ref=left(nullif(p_provider_ref,''),80),
    finished_at=case when v_retry then null else now() end,lease_token=null,lease_until=null
    where id=p_id;
  return true;
end $$;
revoke all on function public.finish_member_sms(uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.finish_member_sms(uuid,uuid,text,text,text,boolean) to service_role;

-- ═══════════════════ 관리자 화면 ═══════════════════

alter table public.admin_actions drop constraint admin_actions_kind_check;
alter table public.admin_actions add constraint admin_actions_kind_check check (kind = any (array[
  'resolve_report','ban','unban','refund','cancel_meeting','review_photo','set_queue',
  'resolve_no_show','set_payments','fulfill_order','reset_photo','retry_notification',
  'set_queue_reason','upsert_place','reconcile_payment','case_transition','automation_rule',
  'automation_approval','policy_activation','admin_security','first_intro_check','beta_manual',
  'operator_sms','set_meeting_areas','member_sms'
]));

create function public.admin_member_sms_status() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_day timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return jsonb_build_object(
    'as_of',now(),
    'enabled',(select enabled from public.member_sms_settings where id),
    'vault_ready',(select count(*)=2 from vault.secrets where name in ('edge_function_base_url','service_role_key')),
    'allowed_members',(select count(*) from public.member_sms_preferences s
      join public.profiles p on p.id=s.user_id and p.account_state='active' where s.allowed),
    'used_today',(select coalesce(sum(attempts),0) from public.member_sms where claimed_at>=v_day),
    'daily_cap',200,
    'submitted_7d',(select count(*) from public.member_sms where state='submitted' and created_at>now()-interval '7 days'),
    'stuck',(select count(*) from public.member_sms
      where state='pending' and not_before<now()-interval '15 minutes'
        and (now() at time zone 'Asia/Seoul')::time>='08:20' and (now() at time zone 'Asia/Seoul')::time<'21:00'),
    'problems_24h',(select count(*) from public.member_sms
      where state in ('failed','unknown','expired') and created_at>now()-interval '24 hours'),
    'last_error',(select error_code from public.member_sms
      where state in ('failed','unknown') and created_at>now()-interval '24 hours' order by created_at desc limit 1));
end $$;
revoke all on function public.admin_member_sms_status() from public,anon;
grant execute on function public.admin_member_sms_status() to authenticated;

create function public.admin_set_member_sms(p_enabled boolean,p_note text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_enabled is null or char_length(btrim(coalesce(p_note,''))) not between 3 and 500 then
    raise exception 'reason required' using errcode='22023'; end if;
  update public.member_sms_settings set enabled=p_enabled,updated_at=now(),updated_by=auth.uid(),
    enabled_at=case when p_enabled then now() end
    where id and enabled is distinct from p_enabled;
  if not found then raise exception 'already set' using errcode='PT409'; end if;
  if not p_enabled then
    update public.member_sms set state='skipped',error_code='switched_off',finished_at=now()
      where state='pending';
  end if;
  insert into public.admin_actions(actor_id,kind,note)
    values(auth.uid(),'member_sms',(case when p_enabled then '켬 — ' else '끔 — ' end)||btrim(p_note));
end $$;
revoke all on function public.admin_set_member_sms(boolean,text) from public,anon;
grant execute on function public.admin_set_member_sms(boolean,text) to authenticated;

-- 문자가 이미 나간 소식은 「전할 소식」에서 알아볼 수 있게 한다.
create or replace function public.admin_member_news() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return jsonb_build_object('as_of',now(),'items',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',x.id,'user_id',x.user_id,'user_name',u.name,'kind',x.kind,'meeting_id',x.meeting_id,
      'created_at',x.created_at,'due_at',x.due_at,'counterpart_name',o.name,
      'request_used_at',x.request_used_at,'sms_sent_at',s.finished_at) order by x.due_at nulls last,x.created_at,x.id)
    from public.member_news_items() x
    join public.profiles u on u.id=x.user_id
    left join public.profiles o on o.id=x.counterpart_id
    left join public.member_sms s on s.notification_id=x.id and s.state='submitted'),'[]'::jsonb));
end $$;

select cron.schedule('member_sms_5m','*/5 * * * *',$cron$select public.member_sms_tick()$cron$);
