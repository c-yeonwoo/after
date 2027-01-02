-- 읽지 않은 만남 요청은 24시간에 취소하지 않는다. (2027-01-02 결정)
--
-- 웹 회원에게는 문자도 메일도 가지 않는다. 앱 안 알림을 열어 보지 않으면 요청이 온
-- 것을 모르는데, 24시간이 지나면 요청이 취소되고 그 소개는 끝났다. 요청한 사람은
-- 상대가 거절한 것인지 못 본 것인지 알 수 없었다.
--
-- 바꾸는 규칙은 하나다.
--   · 요청한 지 24시간 안에 상대가 요청 알림을 읽었다 → 지금처럼 24시간에 끝난다.
--   · 24시간이 되도록 읽지 않았다 → 72시간까지 열어 둔다. 그동안 운영 화면의
--     「전할 소식」에 남아 운영자가 직접 알린다.
-- 72시간은 요청한 사람의 만남 티켓이 묶여 있는 시간의 상한이다.
--
-- 취소 사유 값은 'no_response_24h' 를 그대로 쓴다. 이 값은 「답이 없어 끝난 요청」을
-- 뜻하는 이름으로 티켓 반환·통계·화면 문구가 함께 쓰고 있어, 새 값을 만들면 그
-- 모두를 같이 고쳐야 한다.

create function public.meeting_request_deadline(p_meeting uuid) returns timestamptz
language sql stable security definer set search_path=public,pg_temp as $$
  select case
    when exists(select 1 from public.notifications n
                 where n.meeting_id=m.id and n.user_id=i.female_id
                   and n.kind in ('meeting_requested','meeting_request_reminder')
                   and n.read_at is not null
                   and n.read_at<=t.used_at+interval '24 hours')
      then t.used_at+interval '24 hours'
    when now()<t.used_at+interval '24 hours' then t.used_at+interval '24 hours'
    else t.used_at+interval '72 hours'
  end
  from public.meetings m
  join public.intros i on i.id=m.intro_id
  join public.tickets t on t.id=m.ticket_id
  where m.id=p_meeting
$$;
revoke all on function public.meeting_request_deadline(uuid) from public,anon,authenticated;
grant execute on function public.meeting_request_deadline(uuid) to service_role;

-- 만료 작업. 예전 조건(24시간 경과)에 새 기한을 더한다. 끝난 뒤에는 그 남성의 다음
-- 소개가 5분 주기 작업을 기다리지 않고 바로 가도록 큐를 한 번 밀어 준다.
create or replace function public.expire_unanswered_meetings() returns integer
  language plpgsql security definer set search_path=public,pg_temp as $$
declare r record; n integer:=0;
begin
  for r in select m.id,m.intro_id,m.ticket_id,i.female_id,i.male_id
    from public.meetings m join public.tickets t on t.id=m.ticket_id
    join public.intros i on i.id=m.intro_id
    where m.prefs_submitted_at is null and m.confirmed_at is null
      and m.completed_at is null and m.cancelled_at is null
      and t.used_at<now()-interval '24 hours' and t.state='used' and t.kind='meeting'
      and public.meeting_request_deadline(m.id)<=now()
    order by m.id for update of m skip locked
  loop
    update public.meetings set cancelled_at=now(),cancel_reason='no_response_24h' where id=r.id;
    update public.intros set closed_at=now(),outcome='expired' where id=r.intro_id and closed_at is null;
    perform public.refund_ticket(r.ticket_id,'no_response_24h');
    if exists(select 1 from public.notifications where meeting_id=r.id and user_id=r.female_id
      and kind in ('meeting_requested','meeting_request_reminder') and read_at is not null) then
      perform public.record_meeting_response_warning(r.female_id,r.id,'request_timeout');
    end if;
    perform public.promote_intro_queue(r.male_id);
    n:=n+1;
  end loop;
  return n;
end $$;
revoke all on function public.expire_unanswered_meetings() from public,anon,authenticated;

-- 기한을 직접 계산하던 함수들이 같은 값을 쓰게 한다. 본문의 나머지는 건드리지 않는다.
-- 고칠 자리를 찾지 못하면 배포를 멈춘다.
do $patch$
declare
  original text; modified text;
  fix record;
begin
  for fix in select * from (values
    ('public.check_initial_meeting_reply_deadline()',
     $a$and t.used_at + interval '24 hours' <= clock_timestamp()$a$,
     $b$and public.meeting_request_deadline(old.id) <= clock_timestamp()$b$),
    ('public.home_state_v2_base()',
     $a$select t.used_at + interval '24 hours' into v_deadline$a$,
     $b$select public.meeting_request_deadline(m.id) into v_deadline$b$),
    ('public.my_request_deadlines()',
     $a$select m.id, t.used_at + interval '24 hours', now()$a$,
     $b$select m.id, public.meeting_request_deadline(m.id), now()$b$),
    ('public.admin_meetings_v2(text)',
     $a$then t.used_at+interval '24 hours' end$a$,
     $b$then public.meeting_request_deadline(m.id) end$b$),
    ('public.admin_marketplace_health_v2(text,integer)',
     $a$and t.used_at+interval '24 hours'>now()$a$,
     $b$and public.meeting_request_deadline(m.id)>now()$b$),
    ('public.member_news_items()',
     $a$then t.used_at+interval '24 hours'$a$,
     $b$then public.meeting_request_deadline(m.id)$b$),
    ('public.member_news_items()',
     $a$and t.used_at+interval '24 hours'>now()$a$,
     $b$and public.meeting_request_deadline(m.id)>now()$b$)
  ) as x(fn,old_text,new_text) loop
    original:=pg_get_functiondef(fix.fn::regprocedure);
    modified:=replace(original,fix.old_text,fix.new_text);
    if modified=original then raise exception 'deadline not found in %', fix.fn; end if;
    execute modified;
  end loop;
end $patch$;

-- 답을 막는 검사는 회원 권한으로도 돌 수 있다. 기한 함수는 회원에게 열지 않았으므로
-- 검사 쪽을 소유자 권한으로 돌린다.
alter function public.check_initial_meeting_reply_deadline() security definer
  set search_path=public,pg_temp;
