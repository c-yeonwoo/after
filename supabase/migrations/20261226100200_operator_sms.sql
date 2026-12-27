-- 운영자 문자.
--
-- 신고나 당일 약속 문제가 생겨도 운영자가 관리자 화면을 열기 전에는 알 수 없었다.
-- 이 대기열은 "무슨 일이 생겼는지"만 남긴다. 전화번호와 문자 본문은 저장하지 않는다.
-- 번호는 Edge Function 시크릿(OPERATOR_PHONE·BACKUP_PHONE)에, 문구는 코드에 있다.
--
-- 스위치는 꺼진 채로 배포된다. 꺼져 있으면 행을 만들지 않으므로, 나중에 켜도 그동안의
-- 일이 한꺼번에 나가지 않는다.

create table public.operator_sms_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  enabled_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);
insert into public.operator_sms_settings(id) values(true);

create table public.operator_sms (
  id uuid primary key default gen_random_uuid(),
  target text not null check (target in ('operator','backup')),
  kind text not null check (kind in ('urgent','news','daily','escalation','test')),
  reason text check (reason in ('content_report','no_show_report','safety_support',
                                'meeting_followup','meeting_cancelled','meeting_changed')),
  source_id text check (char_length(source_id)<=80),
  dedupe_key text not null unique,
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
  created_at timestamptz not null default now(),
  check ((kind='urgent')=(reason is not null))
);
create index operator_sms_due on public.operator_sms(not_before,created_at) where state in ('pending','running');
create index operator_sms_recent on public.operator_sms(created_at desc);

alter table public.operator_sms_settings enable row level security;
alter table public.operator_sms enable row level security;
revoke all on public.operator_sms_settings,public.operator_sms from public,anon,authenticated;

-- 문자를 못 쌓았다고 신고 접수나 탈퇴가 되돌아가면 안 된다. 예외는 여기서 끝낸다.
create function public.enqueue_operator_sms(p_target text,p_kind text,p_reason text,
  p_source_id text,p_dedupe_key text,p_ttl interval) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not exists(select 1 from public.operator_sms_settings where enabled) then return false; end if;
  insert into public.operator_sms(target,kind,reason,source_id,dedupe_key,expires_at)
    values(p_target,p_kind,p_reason,p_source_id,p_dedupe_key,now()+p_ttl)
    on conflict(dedupe_key) do nothing;
  return found;
exception when others then
  raise warning 'enqueue_operator_sms failed: %', sqlstate;
  return false;
end $$;
revoke all on function public.enqueue_operator_sms(text,text,text,text,text,interval)
  from public,anon,authenticated;

-- ═══════════════════ 바로 알릴 일 ═══════════════════

-- 관리자가 직접 일으킨 일(과거 건 적재, 운영자 취소, 정지)은 이미 보고 있으므로 보내지 않는다.
create function public.operator_sms_on_case() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_reason text;
begin
  v_reason:=case
    when new.case_type in ('content_report','no_show_report','meeting_followup') then new.case_type
    when new.case_type='support' and new.priority in ('high','critical') then 'safety_support' end;
  if v_reason is not null and new.status='open' and not public.is_admin() then
    perform public.enqueue_operator_sms('operator','urgent',v_reason,new.id::text,
      'case:'||new.id,interval '6 hours');
  end if;
  return new;
end $$;
revoke all on function public.operator_sms_on_case() from public,anon,authenticated;
create trigger operator_sms_on_case after insert on public.ops_cases
  for each row execute function public.operator_sms_on_case();

create or replace function public.meetings_notify() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if tg_op = 'INSERT' then
    perform enqueue_meeting_notification(new.id, 'meeting_requested', true);
    return new;
  end if;

  if old.prefs_submitted_at is null and new.prefs_submitted_at is not null
     and new.confirmed_at is null then
    perform enqueue_meeting_notification(new.id, 'prefs_submitted', false);
  end if;

  if old.confirmed_at is null and new.confirmed_at is not null then
    perform enqueue_meeting_notification(new.id, 'meeting_confirmed',
                                         new.accepted_slot is null);
  end if;

  if old.cancelled_at is null and new.cancelled_at is not null
     and new.confirmed_at is null
     and new.cancel_reason in ('declined', 'no_response_24h') then
    perform enqueue_meeting_notification(new.id, 'meeting_released', false);
  end if;

  -- 이미 지난 약속을 정리하는 것(만난 뒤의 신고·차단·탈퇴)은 "취소"로 알리지 않는다.
  if old.cancelled_at is null and new.cancelled_at is not null
     and new.confirmed_at is not null and new.scheduled_at > now() then
    perform notify_confirmed_meeting_cancelled(new.id, new.cancel_reason);
    if not is_admin() then
      perform enqueue_operator_sms('operator','urgent','meeting_cancelled',new.id::text,
        'cancelled:'||new.id,interval '6 hours');
    end if;
  end if;

  if old.confirmed_at is not null and new.cancelled_at is null
     and new.schedule_revision > old.schedule_revision then
    perform enqueue_operator_sms('operator','urgent','meeting_changed',new.id::text,
      'changed:'||new.id||':'||new.schedule_revision,interval '6 hours');
  end if;

  return new;
end $$;

-- ═══════════════════ 매분 점검 ═══════════════════

-- 아침 요약(09시)과 전할 소식(08~21시, 30분에 한 번). 시각을 받아 시간대별로 검증할 수 있게 한다.
create function public.enqueue_operator_digests(p_at timestamptz) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_local timestamp:=p_at at time zone 'Asia/Seoul'; v_since timestamptz;
begin
  if v_local::time>='09:00' and v_local::time<'12:00' then
    perform public.enqueue_operator_sms('operator','daily',null,null,
      'daily:'||v_local::date,interval '3 hours');
  end if;
  if v_local::time<'08:00' or v_local::time>='21:00' then return; end if;
  -- 보내지 못한 문자는 알린 것으로 치지 않는다. 다음 30분에 다시 알린다.
  select greatest((select enabled_at from public.operator_sms_settings where id),max(created_at))
    into v_since from public.operator_sms
    where kind in ('news','daily') and state not in ('failed','expired');
  if exists(select 1 from public.member_news_items() n
    where n.created_at>v_since
      -- 참석 미확인은 작업함 문자가 따로 간다.
      and n.kind::text<>'meeting_checkin_final'
      -- 같은 취소·변경을 이미 바로 알렸으면 다시 울리지 않는다. 그 약속의 다른 소식은 알린다.
      and not (n.kind::text in ('meeting_cancelled','meeting_checkin_cancelled','meeting_changed')
        and exists(select 1 from public.operator_sms o
          where o.source_id=n.meeting_id::text and o.created_at>=n.created_at
            and o.reason=case when n.kind::text='meeting_changed' then 'meeting_changed' else 'meeting_cancelled' end
            and o.state not in ('failed','skipped','expired')))) then
    perform public.enqueue_operator_sms('operator','news',null,null,
      'news:'||v_local::date||':'||(extract(epoch from v_local::time)::integer/1800),interval '2 hours');
  end if;
end $$;
revoke all on function public.enqueue_operator_digests(timestamptz) from public,anon,authenticated;

-- 대표에게 알린 신고·노쇼·안전 문의가 30분째 '새 작업' 그대로일 때만 대행자에게 알린다.
create function public.enqueue_operator_escalation() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_case uuid;
begin
  select c.id into v_case from public.operator_sms o
    join public.ops_cases c on c.id::text=o.source_id and c.status='open'
    where o.kind='urgent' and o.reason in ('content_report','no_show_report','safety_support')
      and o.state not in ('pending','running') and o.error_code is distinct from 'switched_off'
      and o.created_at<=now()-interval '30 minutes' and o.created_at>now()-interval '24 hours'
      and not exists(select 1 from public.operator_sms b where b.dedupe_key='escalation:'||c.id)
      and not exists(select 1 from public.operator_sms b
        where b.kind='escalation' and b.created_at>now()-interval '30 minutes')
    order by o.created_at limit 1;
  if found then
    perform public.enqueue_operator_sms('backup','escalation',null,v_case::text,
      'escalation:'||v_case,interval '2 hours');
  end if;
end $$;
revoke all on function public.enqueue_operator_escalation() from public,anon,authenticated;

/*
  1) 결과를 못 받은 발송은 unknown 으로 닫는다. 이미 접수됐을 수 있어 다시 보내지 않는다.
  2) 대행자 연락, 아침 요약과 소식을 쌓는다. 하나가 실패해도 나머지와 이미 쌓인
     신고 문자는 나가야 하므로 따로 감싼다.
  3) 보낼 것이 있을 때만 Edge Function 을 깨운다.
*/
create function public.operator_sms_tick() returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_url text; v_key text;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('operator-sms-tick',0)) then return; end if;
  -- 매분 도는 작업이라 실행 기록이 빨리 쌓인다. 문자를 꺼 둔 동안에도 새벽 4시에 정리한다.
  if to_char(now() at time zone 'Asia/Seoul','HH24:MI')='04:00' then
    begin
      delete from public.operator_sms where created_at<now()-interval '90 days';
      delete from cron.job_run_details d using cron.job j
        where j.jobid=d.jobid and j.jobname='operator_sms_1m' and d.end_time<now()-interval '7 days';
    exception when others then raise warning 'operator_sms_tick cleanup failed: %', sqlstate;
    end;
  end if;
  update public.operator_sms set state='unknown',error_code='lease_expired',
    lease_token=null,lease_until=null,finished_at=now()
    where state='running' and lease_until<now();
  update public.operator_sms set state='expired',finished_at=now()
    where state='pending' and expires_at<=now();
  if not exists(select 1 from public.operator_sms_settings where enabled) then return; end if;

  begin perform public.enqueue_operator_escalation();
  exception when others then raise warning 'operator_sms_tick escalation failed: %', sqlstate;
  end;
  begin perform public.enqueue_operator_digests(now());
  exception when others then raise warning 'operator_sms_tick digests failed: %', sqlstate;
  end;

  if not exists(select 1 from public.operator_sms where state='pending' and not_before<=now()) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name='edge_function_base_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name='service_role_key';
  if v_url is null or v_key is null then
    raise warning 'operator_sms_tick: vault secrets missing';
    return;
  end if;
  -- 예전 안내대로 주소 끝에 /functions/v1 을 붙여 넣은 경우에도 같은 곳으로 보낸다.
  perform net.http_post(
    url:=regexp_replace(v_url,'(/functions/v1)?/*$','')||'/functions/v1/send-operator-sms',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||v_key),
    body:='{}'::jsonb,timeout_milliseconds:=60000);
end $$;
revoke all on function public.operator_sms_tick() from public,anon,authenticated;
grant execute on function public.operator_sms_tick() to service_role;

-- ═══════════════════ 발송 워커 ═══════════════════

-- 담을 수 있는데 아직 안 담은 호감. 큐레이션 목록(admin_curation_targets)과 같은 조건이다.
create function public.waiting_likes_count() returns integer
language sql stable security definer set search_path=public,pg_temp as $$
  select count(*)::integer
    from public.affinities a
    join public.eligible_profiles f on f.id=a.from_id and f.gender='female'
    join public.profiles p on p.id=a.to_id and p.gender='male' and p.role='member'
      and p.account_state='active' and p.onboarding_step=7
   where a.verdict='like' and public.meeting_areas_overlap(a.to_id,a.from_id)
     and not after_matching.skip_pair(a.to_id,a.from_id)
     and p.id not in (select after_matching.review_accounts())
     and not exists(select 1 from public.intro_queue q where q.male_id=a.to_id and q.female_id=a.from_id)
     and not exists(select 1 from public.intros i where i.male_id=a.to_id and i.female_id=a.from_id)
$$;
revoke all on function public.waiting_likes_count() from public,anon,authenticated;

/*
  보내기 직전에 아직 필요한지 다시 본다. 이미 처리한 신고나 0건짜리 소식은 건너뛴다.
  하루 50건이 상한이다. 신고가 묻히지 않게 소식·요약은 30건까지만 쓰고, 신고가 쏟아져도
  대행자에게는 갈 수 있게 마지막 5건을 남긴다. 10분 안에 같은 종류가 또 들어오면 앞 문자
  하나로 합친다 — 문구가 같고, 작업함을 열면 모두 보인다.
*/
create function public.claim_operator_sms(p_limit integer default 5)
returns table(id uuid,target text,kind text,reason text,lease_token uuid,counts jsonb)
language plpgsql security definer set search_path=public,pg_temp as $$
declare r public.operator_sms; v_used integer; v_counts jsonb; v_taken integer:=0;
  v_day timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'worker only' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 1 and 10 then
    raise exception 'invalid limit' using errcode='22023'; end if;
  if not exists(select 1 from public.operator_sms_settings where enabled) then return; end if;
  -- 상한 계산이 겹치지 않게 한 번에 한 워커만 가져간다.
  perform pg_advisory_xact_lock(hashtextextended('operator-sms-claim',0));
  select coalesce(sum(o.attempts),0) into v_used from public.operator_sms o where o.claimed_at>=v_day;

  for r in select * from public.operator_sms o
    where o.state='pending' and o.not_before<=now() and o.expires_at>now()
    order by case o.kind when 'urgent' then 0 when 'escalation' then 0 when 'test' then 1 else 2 end,
             o.created_at,o.id
    for update skip locked
  loop
    exit when v_taken>=p_limit or v_used>=50;
    continue when r.kind<>'escalation' and v_used>=case when r.kind in ('news','daily') then 30 else 45 end;
    v_counts:='{}'::jsonb;
    if (r.kind='escalation' or r.reason in ('content_report','no_show_report','safety_support','meeting_followup'))
       and not exists(select 1 from public.ops_cases c where c.id::text=r.source_id and c.status='open') then
      update public.operator_sms o set state='skipped',error_code='already_handled',finished_at=now() where o.id=r.id;
      continue;
    end if;
    if r.reason in ('content_report','no_show_report','safety_support') and exists(
         select 1 from public.operator_sms o join public.ops_cases c on c.id::text=o.source_id and c.status='open'
          where o.reason=r.reason and o.id<>r.id and o.state in ('running','submitted')
            and o.claimed_at>now()-interval '10 minutes') then
      update public.operator_sms o set state='skipped',error_code='just_told',finished_at=now() where o.id=r.id;
      continue;
    end if;
    if r.kind in ('news','daily') then
      v_counts:=jsonb_build_object('news',(select count(*) from public.member_news_items()));
      if r.kind='news' and v_counts->>'news'='0' then
        update public.operator_sms o set state='skipped',error_code='nothing_to_tell',finished_at=now() where o.id=r.id;
        continue;
      end if;
    end if;
    if r.kind='daily' then
      v_counts:=v_counts||jsonb_build_object(
        'today',(select count(*) from public.meetings m where m.confirmed_at is not null
          and m.cancelled_at is null and m.completed_at is null
          and m.scheduled_at>=v_day and m.scheduled_at<v_day+interval '1 day'),
        'cases',(select count(*) from public.ops_cases c where c.status not in ('resolved','superseded')),
        'likes',public.waiting_likes_count());
    end if;
    update public.operator_sms o set state='running',attempts=o.attempts+1,claimed_at=now(),
      lease_token=gen_random_uuid(),lease_until=now()+interval '2 minutes'
      where o.id=r.id returning o.lease_token into r.lease_token;
    v_taken:=v_taken+1; v_used:=v_used+1;
    id:=r.id; target:=r.target; kind:=r.kind; reason:=r.reason; lease_token:=r.lease_token; counts:=v_counts;
    return next;
  end loop;
end $$;
revoke all on function public.claim_operator_sms(integer) from public,anon,authenticated;
grant execute on function public.claim_operator_sms(integer) to service_role;

-- 공급자가 분명히 거절한 일시적 오류(p_retryable)만 두 번 더 시도한다.
create function public.finish_operator_sms(p_id uuid,p_lease_token uuid,p_state text,
  p_error_code text default null,p_provider_ref text default null,p_retryable boolean default false)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare v_retry boolean;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'worker only' using errcode='42501'; end if;
  if p_state is null or p_state not in ('submitted','failed','unknown') then
    raise exception 'invalid result' using errcode='22023'; end if;
  select p_state='failed' and p_retryable and attempts<3 into v_retry from public.operator_sms
    where id=p_id and state='running' and lease_token=p_lease_token for update;
  if not found then return false; end if;
  update public.operator_sms set
    state=case when v_retry then 'pending' else p_state end,
    not_before=case when v_retry then now()+make_interval(mins=>attempts) else not_before end,
    error_code=left(nullif(p_error_code,''),80),provider_ref=left(nullif(p_provider_ref,''),80),
    finished_at=case when v_retry then null else now() end,lease_token=null,lease_until=null
    where id=p_id;
  return true;
end $$;
revoke all on function public.finish_operator_sms(uuid,uuid,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.finish_operator_sms(uuid,uuid,text,text,text,boolean) to service_role;

-- ═══════════════════ 관리자 화면 ═══════════════════

alter table public.admin_actions drop constraint admin_actions_kind_check;
alter table public.admin_actions add constraint admin_actions_kind_check check (kind = any (array[
  'resolve_report','ban','unban','refund','cancel_meeting','review_photo','set_queue',
  'resolve_no_show','set_payments','fulfill_order','reset_photo','retry_notification',
  'set_queue_reason','upsert_place','reconcile_payment','case_transition','automation_rule',
  'automation_approval','policy_activation','admin_security','first_intro_check','beta_manual',
  'operator_sms'
]));

create function public.admin_operator_sms_status() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare v_day timestamptz:=date_trunc('day',now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return jsonb_build_object(
    'as_of',now(),
    'enabled',(select enabled from public.operator_sms_settings where id),
    'enabled_at',(select enabled_at from public.operator_sms_settings where id),
    -- 값은 읽지 않고 이름만 확인한다.
    'vault_ready',(select count(*)=2 from vault.secrets where name in ('edge_function_base_url','service_role_key')),
    'news',(select count(*) from public.member_news_items()),
    'used_today',(select coalesce(sum(attempts),0) from public.operator_sms where claimed_at>=v_day),
    'daily_cap',50,
    -- 매분 깨우는데도 5분 넘게 남아 있으면 발송 함수에 닿지 못하는 것이다.
    'stuck',(select count(*) from public.operator_sms o
      where o.state='pending' and o.not_before<now()-interval '5 minutes'),
    'problems_24h',(select count(*) from public.operator_sms
      where state in ('failed','unknown','expired') and created_at>now()-interval '24 hours'),
    'last_submitted_at',(select max(finished_at) from public.operator_sms where state='submitted'),
    'last_tick_at',(select d.end_time from cron.job_run_details d
      where d.jobid=(select jobid from cron.job where jobname='operator_sms_1m') and d.status='succeeded'
      order by d.runid desc limit 1),
    'recent',coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc,x.id) from (
      select id,target,kind,reason,state,attempts,error_code,created_at,finished_at
        from public.operator_sms order by created_at desc,id limit 20) x),'[]'::jsonb));
end $$;
revoke all on function public.admin_operator_sms_status() from public,anon;
grant execute on function public.admin_operator_sms_status() to authenticated;

create function public.admin_set_operator_sms(p_enabled boolean,p_note text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_enabled is null or char_length(btrim(coalesce(p_note,''))) not between 3 and 500 then
    raise exception 'reason required' using errcode='22023'; end if;
  update public.operator_sms_settings set enabled=p_enabled,updated_at=now(),updated_by=auth.uid(),
    enabled_at=case when p_enabled then now() end
    where id and enabled is distinct from p_enabled;
  if not found then raise exception 'already set' using errcode='PT409'; end if;
  if not p_enabled then
    update public.operator_sms set state='skipped',error_code='switched_off',finished_at=now()
      where state='pending';
  end if;
  insert into public.admin_actions(actor_id,kind,note)
    values(auth.uid(),'operator_sms',(case when p_enabled then '켬 — ' else '끔 — ' end)||btrim(p_note));
end $$;
revoke all on function public.admin_set_operator_sms(boolean,text) from public,anon;
grant execute on function public.admin_set_operator_sms(boolean,text) to authenticated;

create function public.admin_test_operator_sms(p_target text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_target is null or p_target not in ('operator','backup') then
    raise exception 'invalid target' using errcode='22023'; end if;
  if not exists(select 1 from public.operator_sms_settings where enabled) then
    raise exception 'operator sms is off' using errcode='PT409'; end if;
  -- 같은 분 안의 반복 클릭은 한 건이다.
  if not public.enqueue_operator_sms(p_target,'test',null,null,
       'test:'||p_target||':'||to_char(now(),'YYYYMMDDHH24MI'),interval '30 minutes') then
    raise exception 'test already requested' using errcode='PT409'; end if;
  insert into public.admin_actions(actor_id,kind,note) values(auth.uid(),'operator_sms',
    '시험 문자 — '||case p_target when 'operator' then '운영자' else '대행자' end);
end $$;
revoke all on function public.admin_test_operator_sms(text) from public,anon;
grant execute on function public.admin_test_operator_sms(text) to authenticated;

select cron.schedule('operator_sms_1m','* * * * *',$$ select public.operator_sms_tick(); $$);
notify pgrst,'reload schema';
