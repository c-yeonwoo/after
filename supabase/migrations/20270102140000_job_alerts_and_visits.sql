-- 예약 작업이 조용히 멈추는 것을 운영자에게 알리고, 방문과 유입 경로를 사람 구별 없이 하루 건수로 센다.

-- ═══════════ 1. 예약 작업 실패 ═══════════
-- 지금까지 시스템 화면은 작업 18개 가운데 7개만 보여 주었고, 실패해도 열어 보기 전에는 몰랐다.

alter table public.operator_sms drop constraint operator_sms_reason_check;
alter table public.operator_sms add constraint operator_sms_reason_check check (reason in
  ('content_report','no_show_report','safety_support','meeting_followup','meeting_cancelled','meeting_changed','job_failed'));

/*
  지금 실패 중인 작업. 한 번의 일시 오류로 울리지 않게 끝난 실행이 두 번 이어서 실패했을 때만,
  또는 30분 넘게 끝나지 않는 실행이 있을 때만 친다. 실행 기록에는 기본키(runid) 색인뿐이라
  최근 6천 건(약 하루 반)만 본다.
*/
create function public.failing_jobs()
returns table(jobname text, since timestamptz, message text)
language sql stable security definer set search_path = public, pg_temp as $$
  with recent as (
    select d.jobid,d.status,d.start_time,d.end_time,d.return_message,
           row_number() over (partition by d.jobid order by d.runid desc) as n
      from cron.job_run_details d
     where d.runid>(select coalesce(max(runid),0)-6000 from cron.job_run_details)
  ), finished as (
    select r.*,row_number() over (partition by r.jobid order by r.n) as k
      from recent r where r.status in ('succeeded','failed')
  )
  select j.jobname::text,
         coalesce(h.start_time,f.since),
         left(coalesce(case when h.jobid is not null then '30분 넘게 끝나지 않음' end,f.message),300)
    from cron.job j
    left join recent h on h.jobid=j.jobid and h.n=1 and h.status in ('running','starting')
      and h.start_time<now()-interval '30 minutes'
    left join (
      select jobid,min(end_time) as since,max(return_message) filter (where k=1) as message
        from finished where k<=2 group by jobid having count(*)=2 and bool_and(status='failed')
    ) f on f.jobid=j.jobid
   where j.active and (h.jobid is not null or f.jobid is not null)
$$;
revoke all on function public.failing_jobs() from public, anon, authenticated;

-- 낮에만, 여섯 시간에 한 번까지. 여러 작업이 한꺼번에 멈춰도 문자는 한 건이다.
create function public.enqueue_job_failures(p_at timestamptz)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_local timestamp:=p_at at time zone 'Asia/Seoul'; v_job text;
begin
  if v_local::time<'08:00' or v_local::time>='21:00' then return; end if;
  if extract(minute from v_local)::integer%5<>0 then return; end if;
  select jobname into v_job from public.failing_jobs() order by since,jobname limit 1;
  if v_job is null then return; end if;
  perform public.enqueue_operator_sms('operator','urgent','job_failed',v_job,
    'job_failed:'||v_local::date||':'||(extract(hour from v_local)::integer/6),interval '1 hour');
end $$;
revoke all on function public.enqueue_job_failures(timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.operator_sms_tick()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  begin perform public.enqueue_job_failures(now());
  exception when others then raise warning 'operator_sms_tick job failures failed: %', sqlstate;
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
end $function$;

CREATE OR REPLACE FUNCTION public.claim_operator_sms(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, target text, kind text, reason text, lease_token uuid, counts jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
    if r.reason='job_failed' and not exists(select 1 from public.failing_jobs()) then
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
end $function$;

-- 시스템 화면은 등록돼야 할 작업 전부를 보여 준다. 빠진 작업은 일정이 비어 「미등록」으로 보인다.
create or replace function public.admin_system_overview()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v jsonb; v_rest jsonb;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  v:=public.admin_system_before_lifecycle();
  select jsonb_agg(jsonb_build_object('jobname',n.jobname,'schedule',j.schedule,
      'active',coalesce(j.active,false),'last_status',r.status,'last_started_at',r.start_time,
      'last_finished_at',r.end_time,'last_message',left(r.return_message,500)) order by n.ord,n.jobname)
    into v_rest
    from (
      select e.jobname,min(e.ord) as ord from (
        select x.jobname,x.ord from unnest(array['meeting_lifecycle_5m','release_past_meeting_introductions_5m',
          'curation_recommendations_15m','operator_sms_1m','expire_kcp_registration_15m','purge_signup_sessions_15m',
          'purge_unused_kcp_preview_invites','expire-assistant-actions','expire-conversation-preparations',
          'expire-member-introductions','expire-private-assistant','expire-profile-revision-drafts'])
          with ordinality x(jobname,ord)
        union all select c.jobname::text,1000 from cron.job c where c.jobname is not null
      ) e
      where not exists(select 1 from jsonb_array_elements(coalesce(v->'jobs','[]'::jsonb)) s
        where s->>'jobname'=e.jobname)
      group by e.jobname
    ) n
    left join cron.job j on j.jobname=n.jobname
    left join lateral (select d.status,d.start_time,d.end_time,d.return_message from cron.job_run_details d
      where d.jobid=j.jobid order by d.runid desc limit 1) r on true;
  return jsonb_set(v,'{jobs}',coalesce(v->'jobs','[]'::jsonb)||coalesce(v_rest,'[]'::jsonb));
end $$;

-- ═══════════ 2. 방문과 유입 경로 ═══════════
/*
  사람을 구별하지 않는다. 회원 번호·IP·기기 정보·쿠키를 받지도 저장하지도 않고,
  (날짜, 단계, 경로)마다 숫자 하나만 올린다. 같은 사람이 두 번 오면 2다.
*/
create table public.visit_counts (
  day date not null,
  step text not null check (step in ('landing','signup','joined')),
  source text not null check (source in
    ('direct','instagram','threads','kakao','naver','google','blind','friend','other')),
  visits integer not null default 0 check (visits >= 0),
  primary key (day, step, source)
);
alter table public.visit_counts enable row level security;
revoke all on public.visit_counts from public, anon, authenticated;

create function public.count_visit(p_step text, p_source text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if p_step is null or p_step not in ('landing','signup','joined') then return; end if;
  -- 누구나 부를 수 있는 함수다. 숫자가 터무니없이 커지지 않게 한 칸의 상한을 둔다.
  insert into public.visit_counts as v(day,step,source,visits)
    values((now() at time zone 'Asia/Seoul')::date,p_step,
      case when p_source in ('direct','instagram','threads','kakao','naver','google','blind','friend')
        then p_source else 'other' end,1)
    on conflict (day,step,source) do update set visits=v.visits+1 where v.visits<100000;
end $$;
revoke all on function public.count_visit(text,text) from public;
grant execute on function public.count_visit(text,text) to anon, authenticated;

create function public.admin_visit_counts(p_days integer default 14)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_from date:=(now() at time zone 'Asia/Seoul')::date-greatest(1,least(coalesce(p_days,14),90))+1;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return jsonb_build_object('from',v_from,
    'sources',coalesce((select jsonb_agg(to_jsonb(s) order by s.landing+s.signup desc,s.source) from (
      select source,
        coalesce(sum(visits) filter (where step='landing'),0)::integer as landing,
        coalesce(sum(visits) filter (where step='signup'),0)::integer as signup,
        coalesce(sum(visits) filter (where step='joined'),0)::integer as joined
        from public.visit_counts where day>=v_from group by source) s),'[]'::jsonb));
end $$;
revoke all on function public.admin_visit_counts(integer) from public, anon;
grant execute on function public.admin_visit_counts(integer) to authenticated;
