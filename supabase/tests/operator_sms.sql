begin;
select no_plan();
-- 확정된 약속의 취소 알림, 사진 심사 알림, 전할 소식, 운영자 문자 대기열.
alter table public.meetings disable trigger guard_meeting_confirmation;

insert into auth.users(id,email,email_confirmed_at,aud,role)
select ('d1000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid,'opsms-'||n||'@verify.local',now(),
  'authenticated','authenticated' from generate_series(1,10) n;
insert into profiles(id,gender,hub_id,company_email,name,role,phone,phone_verified_at)
select id,case when right(id::text,2)::integer between 5 and 8 then 'female'::gender else 'male'::gender end,
  'gangnam',email,'문자'||right(id::text,2)::integer,
  case when right(id::text,2)='10' then 'admin' else 'member' end,
  '+821099900'||right(id::text,3),now()
  from auth.users where id::text like 'd1000000-%';
create function pg_temp.u(n integer) returns uuid language sql immutable as
  $$ select ('d1000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;

-- 1:신고 2:차단 3:정지 4:운영자 취소 5:지난 약속 6:참석 미확인 7:일정 변경 8:미확정 9:탈퇴
create temp table pairs(n integer primary key,male integer,female integer,meeting uuid default gen_random_uuid(),
  intro uuid default gen_random_uuid(),ticket uuid default gen_random_uuid());
insert into pairs(n,male,female) values(1,1,5),(2,2,6),(3,3,7),(4,4,8),(5,1,6),(6,2,7),(7,3,8),(8,4,5),(9,9,6);
grant select on pairs to authenticated,service_role;
insert into intros(id,male_id,female_id,closed_at,outcome)
  select intro,pg_temp.u(male),pg_temp.u(female),now(),'ticket_used' from pairs;
insert into tickets(id,user_id,payment_id,intro_id,state,kind,used_at,expires_at)
  select ticket,pg_temp.u(male),'opsms-'||n,intro,'used','meeting',now(),now()+interval '1 year' from pairs;
insert into meetings(id,intro_id,ticket_id,male_attendance_policy_ack_at,female_attendance_policy_ack_at)
  select meeting,intro,ticket,now(),now() from pairs;
update meetings m set confirmed_at=now()-interval '3 days',private_opens_at=now()-interval '1 day',
  scheduled_at=case when p.n=5 then now()-interval '1 day' else now()+interval '3 days'+p.n*interval '1 hour' end
  from pairs p where m.id=p.meeting and p.n<>8;
create function pg_temp.m(k integer) returns uuid language sql stable as $$ select meeting from pairs where n=k $$;
create function pg_temp.told(k integer) returns text language sql stable as $$
  select coalesce(string_agg(right(user_id::text,2)::integer||':'||kind::text,',' order by user_id),'')
    from notifications where meeting_id=pg_temp.m(k) and kind::text in ('meeting_cancelled','meeting_checkin_cancelled') $$;
create function pg_temp.queued(like_key text) returns integer language sql stable as $$
  select count(*)::integer from operator_sms where dedupe_key like like_key $$;
grant execute on all functions in schema pg_temp to authenticated,service_role;
delete from notifications where user_id in (select pg_temp.u(n) from generate_series(1,10) n);

-- ═══════════ 권한 ═══════════
select ok(not has_table_privilege('authenticated','operator_sms','select'),'P1 회원은 문자 대기열을 읽지 못한다');
select ok(not has_table_privilege('authenticated','operator_sms_settings','select'),'P2 회원은 문자 스위치를 읽지 못한다');
select ok(not has_table_privilege('authenticated','member_news_deliveries','select'),'P3 회원은 전달 표시를 읽지 못한다');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('enqueue_operator_sms','operator_sms_tick','claim_operator_sms',
    'finish_operator_sms','enqueue_operator_digests','enqueue_operator_escalation','member_news_items','waiting_likes_count','notify_confirmed_meeting_cancelled')
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))),
  0,'P4 내부 함수는 회원이 부를 수 없다');
select is((select count(*)::integer from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('admin_member_news','admin_mark_member_news',
    'admin_operator_sms_status','admin_set_operator_sms','admin_test_operator_sms')
    and has_function_privilege('anon',p.oid,'execute')),0,'P5 관리자 함수는 로그인 전에 부를 수 없다');
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}';
select throws_ok('select admin_member_news()','42501',null,'P6 회원은 전할 소식을 볼 수 없다');
select throws_ok('select admin_operator_sms_status()','42501',null,'P7 회원은 문자 상태를 볼 수 없다');
select throws_ok($$select admin_set_operator_sms(true,'회원 시도')$$,'42501',null,'P8 회원은 문자를 켤 수 없다');
select throws_ok($$select admin_test_operator_sms('operator')$$,'42501',null,'P9 회원은 시험 문자를 보낼 수 없다');
select throws_ok($$select admin_mark_member_news(gen_random_uuid(),true)$$,'42501',null,'P10 회원은 전달 표시를 할 수 없다');
reset role;

-- ═══════════ 꺼져 있을 때 ═══════════
select is((select enabled from operator_sms_settings),false,'S1 문자는 꺼진 채로 배포된다');
insert into ops_cases(case_type,source_id,subject_id,occurrence,priority,due_at,source_revision)
  values('content_report','opsms-off',pg_temp.u(1),1,'high',now()+interval '1 day','1');
select is((select count(*)::integer from operator_sms),0,'S2 꺼져 있으면 신고가 와도 쌓지 않는다');
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000010","role":"authenticated","aal":"aal2"}';
select throws_ok($$select admin_test_operator_sms('operator')$$,'PT409',null,'S3 꺼져 있으면 시험 문자도 보내지 않는다');
select throws_ok($$select admin_set_operator_sms(true,' ')$$,'22023',null,'S4 이유 없이 켤 수 없다');
select lives_ok($$select admin_set_operator_sms(true,'합성 검증')$$,'S5 운영자가 문자를 켠다');
select throws_ok($$select admin_set_operator_sms(true,'합성 검증')$$,'PT409',null,'S6 이미 켜져 있으면 알린다');
reset role;
select is((select count(*)::integer from admin_actions where kind='operator_sms' and actor_id=pg_temp.u(10)),1,
  'S7 켠 사람과 이유가 남는다');
select is(pg_temp.queued('%'),0,'S8 꺼져 있던 동안의 신고를 나중에 보내지 않는다');

-- ═══════════ 확정된 약속의 취소 ═══════════
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000005","role":"authenticated"}';
select lives_ok($$select report_content(pg_temp.u(1),'profile','합성 신고')$$,'C1 신고하면 약속이 취소된다');
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok($$select block_user(pg_temp.u(6))$$,'C2 차단하면 약속이 취소된다');
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000010","role":"authenticated","aal":"aal2"}';
select lives_ok($$select admin_cancel_meeting(pg_temp.m(4),'합성 운영자 취소',false)$$,'C3 운영자가 약속을 취소한다');
reset role;
set local request.jwt.claims='';
select is(pg_temp.told(1),'1:meeting_cancelled','C4 신고당한 쪽만 취소를 안다');
select is(pg_temp.told(2),'6:meeting_cancelled','C5 차단당한 쪽만 취소를 안다');
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000009","role":"authenticated"}';
select lives_ok($$select withdraw_account()$$,'C19 약속이 있어도 탈퇴할 수 있다');
reset role;
set local request.jwt.claims='';
select is(pg_temp.told(9),'6:meeting_cancelled','C20 탈퇴한 사람의 상대만 취소를 안다');
select is(pg_temp.queued('cancelled:'||pg_temp.m(9)),1,'C21 탈퇴로 취소된 약속을 운영자에게 알린다');
select is(pg_temp.told(4),'4:meeting_cancelled,8:meeting_cancelled','C6 운영자 취소는 양쪽이 안다');
select ok((select bool_and(payload='{}'::jsonb or payload is null) from notifications where kind='meeting_cancelled'),
  'C7 취소 알림에 사유를 싣지 않는다');
select is(pg_temp.queued('cancelled:'||pg_temp.m(1)),1,'C8 신고로 취소된 약속을 운영자에게 알린다');
select is(pg_temp.queued('cancelled:'||pg_temp.m(4)),0,'C9 운영자가 직접 취소한 약속은 알리지 않는다');
select is((select count(*)::integer from operator_sms o join ops_cases c on c.id::text=o.source_id
  where o.reason='content_report' and c.case_type='content_report'),1,'C10 신고 접수도 따로 알린다');

update meetings set cancelled_at=now(),cancel_reason='blocked' where id=pg_temp.m(5);
select is(pg_temp.told(5),'','C11 이미 지난 약속은 취소로 알리지 않는다');
update meetings set cancelled_at=now(),cancel_reason='declined' where id=pg_temp.m(8);
select is(pg_temp.told(8),'','C12 확정 전 거절에는 취소 알림이 없다');
select is((select count(*)::integer from notifications where meeting_id=pg_temp.m(8) and kind='meeting_released'),1,
  'C13 확정 전 거절의 기존 티켓 안내는 그대로다');
update meetings set cancelled_at=now(),cancel_reason='checkin_no_response' where id=pg_temp.m(6);
insert into notifications(user_id,kind,meeting_id) values(pg_temp.u(7),'meeting_checkin_cancelled',pg_temp.m(6))
  on conflict do nothing;
select is(pg_temp.told(6),'2:meeting_checkin_cancelled,7:meeting_checkin_cancelled',
  'C14 참석 미확인 취소는 두 사람 모두 한 번씩 안다');
update profiles set account_state='banned' where id=pg_temp.u(3);
update meetings set cancelled_at=now(),cancel_reason='counterpart_banned' where id=pg_temp.m(3);
select is(pg_temp.told(3),'7:meeting_cancelled','C15 정지된 회원에게는 알리지 않는다');
update profiles set account_state='active' where id=pg_temp.u(3);
update meetings set schedule_revision=schedule_revision+1,scheduled_at=scheduled_at+interval '1 day' where id=pg_temp.m(7);
select is(pg_temp.queued('changed:'||pg_temp.m(7)||':%'),1,'C16 확정된 약속 시간이 바뀌면 운영자에게 알린다');

-- 알림을 못 만들어도 원래 작업은 끝나야 한다.
select lives_ok($$select enqueue_operator_sms('operator','urgent','없는 사유','x','bad',interval '1 hour')$$,
  'C17 문자 적재 실패가 예외로 번지지 않는다');
select is(pg_temp.queued('bad'),0,'C18 잘못된 문자는 쌓이지 않는다');

-- ═══════════ 사진 심사 ═══════════
update profiles set photo_state='pending' where id in (pg_temp.u(1),pg_temp.u(5));
update profiles set photo_state='approved',photo_reviewed_at=now() where id=pg_temp.u(1);
update profiles set photo_state='rejected',photo_reviewed_at=now(),photo_reject_reason='얼굴이 보이지 않음' where id=pg_temp.u(5);
select is((select string_agg(kind::text,',' order by kind::text) from notifications
  where user_id in (pg_temp.u(1),pg_temp.u(5)) and kind::text like 'photo_%'),'photo_approved,photo_rejected',
  'F1 사진 심사 결과를 회원에게 남긴다');
update profiles set photo_state='pending',photo_reviewed_at=null where id=pg_temp.u(5);
select is((select count(*)::integer from notifications where user_id=pg_temp.u(5) and kind::text like 'photo_%'),1,
  'F2 다시 올린 사진은 심사 전까지 알림이 없다');

-- ═══════════ 전할 소식 ═══════════
create function pg_temp.news(k uuid) returns text language sql stable as $$
  select coalesce(string_agg(right(user_id::text,2)::integer||':'||kind::text,',' order by user_id,kind::text),'')
    from member_news_items() where meeting_id=k $$;
create function pg_temp.has_news(n integer,k text) returns boolean language sql stable as $$
  select exists(select 1 from member_news_items() where user_id=pg_temp.u(n) and kind::text=k) $$;
select is(pg_temp.news(pg_temp.m(1)),'1:meeting_cancelled','N1 취소 소식이 전할 목록에 나온다');
select ok(pg_temp.has_news(1,'photo_approved'),'N2 승인된 사진 소식이 나온다');
select ok(not pg_temp.has_news(5,'photo_rejected'),'N3 이미 다시 올린 사진의 반려 소식은 빠진다');
update notifications set dispatch_state='submitted',sent_at=now() where meeting_id=pg_temp.m(1);
select is(pg_temp.news(pg_temp.m(1)),'','N4 앱 푸시가 접수된 소식은 빠진다');
update notifications set dispatch_state='unavailable',sent_at=null where meeting_id=pg_temp.m(1);
update notifications set read_at=now() where meeting_id=pg_temp.m(2);
select is(pg_temp.news(pg_temp.m(2)),'','N5 회원이 앱에서 읽은 소식은 빠진다');
update profiles set account_state='banned' where id=pg_temp.u(8);
select is(pg_temp.news(pg_temp.m(4)),'4:meeting_cancelled','N6 정지된 회원의 소식은 빠진다');
update profiles set account_state='active' where id=pg_temp.u(8);
insert into notifications(user_id,kind,meeting_id) values(pg_temp.u(2),'feedback_followup',pg_temp.m(6));
select ok(not pg_temp.has_news(2,'feedback_followup'),'N7 후기 재촉은 운영자에게 맡기지 않는다');

set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000010","role":"authenticated","aal":"aal2"}';
create temp table news_before as select x from jsonb_array_elements(admin_member_news()->'items') x
  where x->>'meeting_id'=pg_temp.m(1)::text;
select is((select x->>'user_name' from news_before),'문자1','N8 운영자는 누구에게 전할지 본다');
select lives_ok($$select admin_mark_member_news((select (x->>'id')::uuid from news_before),true)$$,'N9 전달 완료로 표시한다');
select lives_ok($$select admin_mark_member_news((select (x->>'id')::uuid from news_before),true)$$,'N10 두 번 눌러도 괜찮다');
select ok(not exists(select 1 from jsonb_array_elements(admin_member_news()->'items') x
  where x->>'meeting_id'=pg_temp.m(1)::text),'N11 전한 소식은 목록에서 빠진다');
select lives_ok($$select admin_mark_member_news((select (x->>'id')::uuid from news_before),false)$$,'N12 전달 표시를 되돌린다');
select ok(exists(select 1 from jsonb_array_elements(admin_member_news()->'items') x
  where x->>'meeting_id'=pg_temp.m(1)::text),'N13 되돌리면 다시 나온다');
select throws_ok($$select admin_mark_member_news(gen_random_uuid(),true)$$,'P0002',null,'N14 없는 소식은 표시할 수 없다');
reset role;
set local request.jwt.claims='';

-- ═══════════ 발송 워커 ═══════════
set local role authenticated;
select throws_ok('select * from claim_operator_sms()','42501',null,'W1 회원은 워커 함수를 부를 수 없다');
reset role;
set local request.jwt.claims='{"role":"service_role"}';
-- 신고 처리를 먼저 시작하면 문자는 필요 없다.
insert into ops_cases(case_type,source_id,subject_id,occurrence,priority,due_at,source_revision)
  values('no_show_report','opsms-handled',pg_temp.u(1),1,'high',now()+interval '1 day','1');
update ops_cases set status='in_progress' where source_id='opsms-handled';
create temp table claimed as select * from claim_operator_sms(10);
select ok(exists(select 1 from claimed where reason='content_report') and exists(select 1 from claimed where reason='meeting_cancelled'),
  'W2 신고와 취소 문자를 가져간다');
select is((select state||':'||error_code from operator_sms o join ops_cases c on c.id::text=o.source_id
  where c.source_id='opsms-handled'),'skipped:already_handled','W3 이미 처리를 시작한 작업은 보내지 않는다');
select is((select count(*)::integer from claim_operator_sms(10)),0,'W4 가져간 문자를 다시 가져가지 않는다');
select ok(finish_operator_sms(id,lease_token,'submitted',null,'M1'),'W5 접수 결과를 남긴다')
  from claimed where reason='content_report';
select ok(not finish_operator_sms(id,lease_token,'failed','late'),'W6 끝난 문자의 결과를 바꾸지 못한다')
  from claimed where reason='content_report';
create temp table one as select * from claimed where reason='meeting_cancelled' order by id limit 1;
select ok(finish_operator_sms(id,lease_token,'unknown','no_response',null,true),'W7 결과를 모르면 그대로 닫는다') from one;
select is((select state from operator_sms where id=(select id from one)),'unknown','W8 결과를 모르는 문자는 다시 보내지 않는다');
create temp table two as select * from claimed where reason='meeting_changed';
select ok(finish_operator_sms(id,lease_token,'failed','429_x',null,true),'W9 잠시 거절된 문자를 기록한다') from two;
select ok((select state='pending' and not_before>now() from operator_sms where id=(select id from two)),
  'W10 분명히 거절된 일시 오류만 미뤄서 다시 시도한다');
update operator_sms set attempts=3,state='running',lease_token=(select lease_token from two),lease_until=now()+interval '1 minute'
  where id=(select id from two);
select ok(finish_operator_sms(id,lease_token,'failed','429_x',null,true),'W11 세 번째 거절을 기록한다') from two;
select is((select state from operator_sms where id=(select id from two)),'failed','W12 세 번 거절되면 그만 보낸다');
select throws_ok($$select finish_operator_sms(gen_random_uuid(),gen_random_uuid(),'pending')$$,'22023',null,'W13 정해진 결과만 받는다');

-- 신고가 이어져도 10분 안의 같은 문자는 하나로 합친다.
insert into ops_cases(case_type,source_id,subject_id,occurrence,priority,due_at,source_revision)
  select 'no_show_report','opsms-burst-'||n,pg_temp.u(1),1,'high',now()+interval '1 day','1' from generate_series(1,3) n;
select is((select count(*)::integer from claim_operator_sms(10) where reason='no_show_report'),1,'W17 이어진 신고는 문자 한 통으로 알린다');
select is((select string_agg(distinct o.state||':'||o.error_code,',') from operator_sms o join ops_cases c on c.id::text=o.source_id
  where c.source_id like 'opsms-burst-%' and o.state<>'running'),'skipped:just_told','W18 합친 문자는 이유를 남긴다');
update ops_cases set status='resolved',resolved_at=now() where source_id like 'opsms-burst-%';

-- 하루 상한: 소식·요약은 30건, 신고는 45건, 대행자 문자까지 합쳐 50건이다.
insert into operator_sms(target,kind,dedupe_key,expires_at) values('operator','news','cap-news',now()+interval '1 hour');
insert into operator_sms(target,kind,dedupe_key,expires_at) values('operator','test','cap-test',now()+interval '1 hour');
insert into operator_sms(target,kind,dedupe_key,expires_at,state,attempts,claimed_at)
  values('operator','test','cap-used',now(),'submitted',30,now());
create temp table capped as select * from claim_operator_sms(10);
select is((select string_agg(kind,',') from capped),'test','W14 30건을 넘으면 소식 문자를 보내지 않는다');
update operator_sms set attempts=0 where dedupe_key='cap-used';
create temp table news_sms as select * from claim_operator_sms(10);
select is((select (counts->>'news')::integer from news_sms where kind='news'),(select count(*)::integer from member_news_items()),
  'W15 소식 문자의 건수는 보내는 순간의 목록과 같다');
update operator_sms set attempts=45-(select sum(attempts) from operator_sms where claimed_at is not null and dedupe_key<>'cap-used')
  where dedupe_key='cap-used';
insert into operator_sms(target,kind,reason,source_id,dedupe_key,expires_at)
  values('operator','urgent','meeting_changed','x','cap-urgent',now()+interval '1 hour');
insert into operator_sms(target,kind,source_id,dedupe_key,expires_at)
  select 'backup','escalation',id::text,'cap-escalation',now()+interval '1 hour' from ops_cases
    where case_type='content_report' and status='open' limit 1;
select is((select string_agg(kind,',') from claim_operator_sms(10)),'escalation','W19 신고가 쏟아져도 대행자 문자 몫은 남는다');
update operator_sms set attempts=50 where dedupe_key='cap-used';
select is((select count(*)::integer from claim_operator_sms(10)),0,'W16 하루 50건을 넘으면 멈춘다');
delete from operator_sms where dedupe_key like 'cap-%';

-- ═══════════ 매분 점검 ═══════════
update operator_sms set state='running',lease_token=gen_random_uuid(),lease_until=now()-interval '1 second'
  where id=(select id from two);
insert into operator_sms(target,kind,dedupe_key,created_at,expires_at)
  values('operator','test','old-pending',now()-interval '2 hours',now()-interval '1 hour');
select lives_ok('select operator_sms_tick()','T1 매분 점검이 돈다');
select is((select state||':'||error_code from operator_sms where id=(select id from two)),'unknown:lease_expired',
  'T2 결과를 못 받은 발송은 결과 불명으로 닫는다');
select is((select state from operator_sms where dedupe_key='old-pending'),'expired','T3 기한이 지난 문자는 늦게 보내지 않는다');
select is(pg_temp.queued('escalation:%'),0,'T4 신고 직후에는 대행자를 부르지 않는다');
update operator_sms set created_at=now()-interval '31 minutes'
  where reason='content_report' or source_id=(select id::text from ops_cases where source_id='opsms-handled');
select operator_sms_tick();
select is((select string_agg(c.case_type||':'||o.target,',') from operator_sms o
  join ops_cases c on 'escalation:'||c.id=o.dedupe_key),'content_report:backup',
  'T5 30분째 새 작업인 신고만 대행자에게 알린다');
select operator_sms_tick();
select is(pg_temp.queued('escalation:%'),1,'T6 같은 신고로 두 번 부르지 않는다');
-- 켜고 끈 사이의 신고는 대표에게 알린 적이 없으므로 대행자도 부르지 않는다.
delete from operator_sms where kind='escalation';
update operator_sms set state='skipped',error_code='switched_off' where reason='content_report';
select enqueue_operator_escalation();
select is(pg_temp.queued('escalation:%'),0,'T7 꺼서 취소한 신고 문자로 대행자를 부르지 않는다');

-- 아침 요약과 소식의 시간대
create function pg_temp.digest(at_kst text) returns text language plpgsql as $$
begin
  delete from operator_sms where kind in ('news','daily');
  perform enqueue_operator_digests((date '2027-01-04'+at_kst::time) at time zone 'Asia/Seoul');
  return coalesce((select string_agg(kind,',' order by kind) from operator_sms where kind in ('news','daily')),'');
end $$;
update operator_sms_settings set enabled_at=now()-interval '1 hour';
select ok(exists(select 1 from member_news_items()),'D0 전할 소식이 있는 상태에서 확인한다');
select is(pg_temp.digest('07:59'),'','D1 아침 8시 전에는 소식 문자가 없다');
select is(pg_temp.digest('08:00'),'news','D2 밤사이 생긴 소식은 8시에 알린다');
select is(pg_temp.digest('09:00'),'daily','D3 9시 요약에 소식 건수가 있어 소식 문자를 따로 보내지 않는다');
select is(pg_temp.digest('11:59'),'daily','D4 9시에 못 보낸 요약은 정오 전까지 보낸다');
select is(pg_temp.digest('21:00'),'','D5 밤 9시부터는 소식 문자가 없다');
select is(pg_temp.digest('12:00'),'news','D6 낮에는 새 소식을 알린다');
select enqueue_operator_digests(timestamptz '2027-01-04 12:31+09');
select is(pg_temp.queued('news:%'),1,'D7 알린 뒤 새로 생긴 소식이 없으면 다시 보내지 않는다');
update operator_sms set state='failed' where kind='news';
select enqueue_operator_digests(timestamptz '2027-01-04 12:31+09');
select is(pg_temp.queued('news:%'),2,'D8 보내지 못한 소식은 다음 30분에 다시 알린다');
update notifications set read_at=now();
insert into notifications(user_id,kind,meeting_id) values(pg_temp.u(8),'meeting_changed',pg_temp.m(7));
select is(pg_temp.digest('12:00'),'','D9 바로 알린 시간 변경을 소식 문자로 또 알리지 않는다');
insert into notifications(user_id,kind,meeting_id) values(pg_temp.u(8),'meeting_confirmed',pg_temp.m(7));
select is(pg_temp.digest('12:00'),'news','D10 시간이 바뀐 적 있는 약속의 다른 소식은 알린다');
update notifications set read_at=now();
insert into notifications(user_id,kind,meeting_id) values(pg_temp.u(8),'meeting_cancelled',pg_temp.m(4))
  on conflict(user_id,kind,meeting_id,event_version) do update set read_at=null;
select is(pg_temp.digest('12:00'),'news','D11 운영자가 직접 취소한 약속도 전할 소식으로 알린다');
delete from operator_sms where kind in ('news','daily');

insert into operator_sms(target,kind,dedupe_key,expires_at,not_before)
  values('operator','test','stuck',now()+interval '1 hour',now()-interval '6 minutes');
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000010","role":"authenticated","aal":"aal2"}';
select is((admin_operator_sms_status()->>'stuck')::integer,1,'T10 5분 넘게 나가지 못한 문자를 화면에 알린다');
set local request.jwt.claims='';
delete from operator_sms where dedupe_key='stuck';
select ok(exists(select 1 from cron.job where jobname='operator_sms_1m' and schedule='* * * * *'),'T8 매분 예약돼 있다');

-- ═══════════ 앱 푸시 직전 확인 ═══════════
create function pg_temp.relevant(n integer,k text) returns boolean language plpgsql as $$
declare v uuid; t uuid:=gen_random_uuid();
begin
  update notifications set dispatch_state='running',lease_token=t,lease_until=now()+interval '1 minute',sent_at=null
    where user_id=pg_temp.u(n) and kind::text=k returning id into v;
  return notification_push_still_relevant(v,t);
end $$;
set local request.jwt.claims='{"role":"service_role"}';
select is(pg_temp.relevant(1,'meeting_cancelled'),true,'R1 다가올 약속의 취소는 푸시한다');
select is(pg_temp.relevant(1,'photo_approved'),true,'R2 승인된 사진 알림은 푸시한다');
update profiles set photo_state='pending',photo_reviewed_at=null where id=pg_temp.u(1);
select is(pg_temp.relevant(1,'photo_approved'),false,'R3 사진을 바꾼 뒤에는 지난 승인 알림을 보내지 않는다');
update meetings set scheduled_at=now()-interval '1 minute' where id=pg_temp.m(1);
select is(pg_temp.relevant(1,'meeting_cancelled'),false,'R4 약속 시각이 지난 취소는 늦게 보내지 않는다');

set local request.jwt.claims='';

-- ═══════════ 알림 실패가 원래 작업을 되돌리지 않는다 ═══════════
create function pg_temp.boom() returns trigger language plpgsql as $$ begin raise exception 'synthetic failure'; end $$;
create trigger zz_boom before insert on notifications for each row
  when (new.kind::text in ('meeting_cancelled','photo_approved')) execute function pg_temp.boom();
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000003","role":"authenticated"}';
select lives_ok($$select block_user(pg_temp.u(8))$$,'X1 취소 알림을 못 만들어도 차단은 끝난다');
reset role;
set local request.jwt.claims='';
select is((select cancel_reason from meetings where id=pg_temp.m(7)),'blocked','X2 약속도 취소된 채로 남는다');
select lives_ok($$update profiles set photo_state='approved',photo_reviewed_at=now() where id=pg_temp.u(1)$$,
  'X3 사진 알림을 못 만들어도 심사는 끝난다');
select is((select photo_state::text from profiles where id=pg_temp.u(1)),'approved','X4 심사 결과가 남는다');
drop trigger zz_boom on notifications;

-- 발송 함수 호출은 트랜잭션이 커밋돼야 나간다. 이 테스트는 롤백되므로 실제 요청은 없다.
delete from vault.secrets where name in ('edge_function_base_url','service_role_key');
select vault.create_secret('http://opsms.invalid/functions/v1/','edge_function_base_url');
select vault.create_secret('synthetic-key','service_role_key');
insert into operator_sms(target,kind,dedupe_key,expires_at) values('operator','test','wake',now()+interval '1 hour');
select operator_sms_tick();
select is((select string_agg(distinct url,',') from net.http_request_queue where url like 'http://opsms.invalid%'),
  'http://opsms.invalid/functions/v1/send-operator-sms','T9 주소 끝에 경로가 붙어 있어도 발송 함수를 바르게 부른다');
delete from operator_sms where dedupe_key='wake';

-- ═══════════ 끄기 ═══════════
set local role authenticated;
set local request.jwt.claims='{"sub":"d1000000-0000-0000-0000-000000000010","role":"authenticated","aal":"aal2"}';
select lives_ok($$select admin_test_operator_sms('backup')$$,'O1 시험 문자를 요청한다');
select throws_ok($$select admin_test_operator_sms('backup')$$,'PT409',null,'O2 연달아 누르면 한 건만 보낸다');
select throws_ok($$select admin_test_operator_sms('member')$$,'22023',null,'O3 정해진 두 번호로만 보낸다');
select is((admin_operator_sms_status()->>'enabled')::boolean,true,'O4 상태를 읽는다');
select ok(admin_operator_sms_status()::text not like '%문자1%' and admin_operator_sms_status()::text not like '%+8210%',
  'O5 상태 응답에 이름과 번호가 없다');
select lives_ok($$select admin_set_operator_sms(false,'합성 검증 끝')$$,'O6 문자를 끈다');
reset role;
select is((select count(*)::integer from operator_sms where state='pending'),0,'O7 끄면 기다리던 문자도 취소된다');
insert into ops_cases(case_type,source_id,subject_id,occurrence,priority,due_at,source_revision)
  values('content_report','opsms-off-2',pg_temp.u(1),1,'high',now()+interval '1 day','1');
select is((select count(*)::integer from operator_sms where state='pending'),0,'O8 끈 뒤의 신고는 쌓지 않는다');

select * from finish();
rollback;
