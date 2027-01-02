begin;
select no_plan();
-- 예약 작업 실패 알림과 방문 건수.
insert into auth.users(id,email,email_confirmed_at,aud,role) values
  ('d2000000-0000-0000-0000-000000000001','jobs-1@verify.local',now(),'authenticated','authenticated'),
  ('d2000000-0000-0000-0000-000000000009','jobs-9@verify.local',now(),'authenticated','authenticated');
insert into profiles(id,gender,hub_id,company_email,name,role) values
  ('d2000000-0000-0000-0000-000000000001','male','gangnam','jobs-1@verify.local','작업일','member'),
  ('d2000000-0000-0000-0000-000000000009','male','gangnam','jobs-9@verify.local','작업구','admin');
-- 실제 작업의 기록과 섞이지 않게 시험용 작업만 남긴다. 모두 되돌린다.
delete from cron.job_run_details;
delete from operator_sms;
select cron.schedule('test_job_a','0 0 1 1 *','select 1');
select cron.schedule('test_job_b','0 0 1 1 *','select 1');
-- 시험 중에 실제 작업이 돌아도 시험 기록이 항상 더 나중 번호다.
create temp sequence run_ids start 1000000000000;
create function pg_temp.ran(p_job text,p_status text,p_start timestamptz,p_end timestamptz default null)
returns void language sql as $$
  insert into cron.job_run_details(jobid,runid,job_pid,database,username,command,status,return_message,start_time,end_time)
  select j.jobid,nextval('run_ids'),1,'postgres','postgres','select 1',p_status,p_status||' 문구',p_start,p_end
    from cron.job j where j.jobname=p_job $$;
create function pg_temp.failing() returns text language sql as $$
  select coalesce(string_agg(jobname,',' order by jobname),'') from failing_jobs() $$;

-- ═══════════ 실패 판단 ═══════════
select is(pg_temp.failing(),'','J1 기록이 없으면 실패가 아니다');
select pg_temp.ran('test_job_a','succeeded',now()-interval '20 minutes',now()-interval '20 minutes');
select pg_temp.ran('test_job_a','failed',now()-interval '15 minutes',now()-interval '15 minutes');
select is(pg_temp.failing(),'','J2 한 번의 실패로는 울리지 않는다');
select pg_temp.ran('test_job_a','failed',now()-interval '10 minutes',now()-interval '10 minutes');
select is(pg_temp.failing(),'test_job_a','J3 두 번 이어서 실패하면 실패로 본다');
select is((select message from failing_jobs()),'failed 문구','J4 마지막 오류 문구를 함께 준다');
select pg_temp.ran('test_job_a','running',now()-interval '1 minute');
select is(pg_temp.failing(),'test_job_a','J5 지금 도는 실행은 판단에 넣지 않는다');
select pg_temp.ran('test_job_b','running',now()-interval '31 minutes');
select is(pg_temp.failing(),'test_job_a,test_job_b','J6 30분 넘게 끝나지 않는 실행도 실패로 본다');
select ok(not has_function_privilege('authenticated','failing_jobs()','execute')
  and not has_function_privilege('authenticated','enqueue_job_failures(timestamptz)','execute'),
  'J7 회원은 작업 상태를 볼 수 없다');

-- ═══════════ 문자 ═══════════
update operator_sms_settings set enabled=false;
select enqueue_job_failures(timestamptz '2027-01-05 10:00+09');
select is((select count(*)::integer from operator_sms),0,'J8 문자를 꺼 두면 쌓지 않는다');
update operator_sms_settings set enabled=true,enabled_at=now();
select enqueue_job_failures(timestamptz '2027-01-05 03:00+09');
select is((select count(*)::integer from operator_sms),0,'J9 밤에는 울리지 않는다');
select enqueue_job_failures(timestamptz '2027-01-05 10:03+09');
select is((select count(*)::integer from operator_sms),0,'J10 5분에 한 번만 살핀다');
select enqueue_job_failures(timestamptz '2027-01-05 10:05+09');
select enqueue_job_failures(timestamptz '2027-01-05 11:05+09');
select is((select count(*)::integer from operator_sms where reason='job_failed' and kind='urgent'),1,
  'J11 작업이 여러 개 멈춰도 여섯 시간에 한 건이다');
select enqueue_job_failures(timestamptz '2027-01-05 12:05+09');
select is((select count(*)::integer from operator_sms where reason='job_failed'),2,'J12 계속 실패하면 다음 시간대에 다시 알린다');
set local request.jwt.claims='{"role":"service_role"}';
select is((select count(*)::integer from claim_operator_sms(1)),1,'J13 아직 실패 중이면 보낸다');
select pg_temp.ran('test_job_a','succeeded',now(),now());
select pg_temp.ran('test_job_b','succeeded',now(),now());
select is(pg_temp.failing(),'','J14 다시 성공하면 실패에서 빠진다');
select is((select count(*)::integer from claim_operator_sms(5)),0,'J15 그사이 나았으면 보내지 않는다');
select is((select error_code from operator_sms where reason='job_failed' and state='skipped'),'already_handled',
  'J16 보내지 않은 이유를 남긴다');

-- ═══════════ 시스템 화면 ═══════════
set local role authenticated;
set local request.jwt.claims='{"sub":"d2000000-0000-0000-0000-000000000009","role":"authenticated","aal":"aal2"}';
select is((select count(*)::integer from jsonb_array_elements(admin_system_overview()->'jobs') j
  where j->>'jobname' in ('operator_sms_1m','curation_recommendations_15m','drain_notification_outbox_5m',
    'automation_reminder_tick','meeting_lifecycle_5m','test_job_a')),6,'J17 모든 예약 작업이 화면에 나온다');
select is((select count(*)::integer from (select j->>'jobname' from jsonb_array_elements(
  admin_system_overview()->'jobs') j group by 1 having count(*)>1) d),0,'J18 같은 작업이 두 번 나오지 않는다');
reset role;
select cron.unschedule('purge_signup_sessions_15m');
set local role authenticated;
select is((select j->>'schedule' from jsonb_array_elements(admin_system_overview()->'jobs') j
  where j->>'jobname'='purge_signup_sessions_15m'),null,'J19 사라진 작업은 일정이 빈 채로 보인다');
reset role;

-- ═══════════ 방문 건수 ═══════════
delete from visit_counts;
set local role anon;
set local request.jwt.claims='{"role":"anon"}';
select lives_ok($$select count_visit('landing','blind')$$,'V1 로그인 전에도 셀 수 있다');
select lives_ok($$select count_visit('landing','blind')$$,'V2 같은 경로를 다시 센다');
select lives_ok($$select count_visit('landing','010-0000-0000')$$,'V3 모르는 경로도 막지 않는다');
select lives_ok($$select count_visit('비밀','blind')$$,'V4 모르는 단계는 조용히 버린다');
select lives_ok($$select count_visit(null,null)$$,'V5 빈 값도 오류를 내지 않는다');
select throws_ok('select * from visit_counts','42501',null,'V6 로그인 전에는 건수를 읽을 수 없다');
reset role;
select is((select string_agg(step||':'||source||':'||visits,',' order by source) from visit_counts),
  'landing:blind:2,landing:other:1','V7 목록에 없는 경로는 원문 없이 other 로 접는다');
update visit_counts set visits=100000 where source='blind';
select count_visit('landing','blind');
select is((select visits from visit_counts where source='blind'),100000,'V8 한 칸의 상한을 넘지 않는다');
select is((select array_agg(column_name::text order by ordinal_position) from information_schema.columns
  where table_schema='public' and table_name='visit_counts'),array['day','step','source','visits'],
  'V9 사람을 가리키는 칸이 없다');
select is((select prorettype::regtype::text from pg_proc where oid='public.count_visit(text,text)'::regprocedure),'void',
  'V9-1 로그인 전에 부를 수 있지만 아무것도 돌려주지 않는다');
set local role authenticated;
set local request.jwt.claims='{"sub":"d2000000-0000-0000-0000-000000000001","role":"authenticated","aal":"aal2"}';
select throws_ok('select admin_visit_counts()','42501',null,'V10 회원은 집계를 볼 수 없다');
set local request.jwt.claims='{"sub":"d2000000-0000-0000-0000-000000000009","role":"authenticated","aal":"aal2"}';
select is(admin_visit_counts()->'sources'->0->>'source','blind','V11 운영자는 경로별 건수를 많은 순으로 본다');

select * from finish();
rollback;
