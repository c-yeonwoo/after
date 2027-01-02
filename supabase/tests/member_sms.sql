begin;
select no_plan();
-- 회원 문자. 기본은 꺼짐이고, 운영자가 켜고 회원이 고른 경우에만 나간다.
insert into auth.users(id,email,email_confirmed_at,aud,role)
select ('d3000000-0000-0000-0000-00000000000'||n)::uuid,'msms-'||n||'@verify.local',now(),'authenticated','authenticated'
  from generate_series(1,6) n union all
select 'd3000000-0000-0000-0000-000000000009','msms-9@verify.local',now(),'authenticated','authenticated';
insert into profiles(id,gender,hub_id,company_email,name,role,phone,phone_verified_at,onboarding_step)
select ('d3000000-0000-0000-0000-00000000000'||n)::uuid,case when n%2=1 then 'male' else 'female' end::gender,'gangnam',
  'msms-'||n||'@verify.local','문자'||n,'member','+82100000900'||n,now(),7 from generate_series(1,6) n;
insert into profiles(id,gender,hub_id,company_email,name,role) values
  ('d3000000-0000-0000-0000-000000000009','male','gangnam','msms-9@verify.local','문자운영','admin');
delete from member_sms;

create function pg_temp.as_user(p_n integer,p_aal text default 'aal1') returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub','d3000000-0000-0000-0000-00000000000'||p_n,
    'role','authenticated','aal',p_aal)::text,true) $$;
create function pg_temp.worker() returns void language sql as $$
  select set_config('request.jwt.claims','{"role":"service_role"}',true) $$;
-- 소개 카드와 그 알림을 함께 만든다.
create function pg_temp.intro(p_male integer,p_female integer) returns uuid language plpgsql as $$
declare q uuid; n uuid;
begin
  insert into intro_queue(male_id,female_id,position,delivered_at,expires_at)
    values(('d3000000-0000-0000-0000-00000000000'||p_male)::uuid,('d3000000-0000-0000-0000-00000000000'||p_female)::uuid,
      (select coalesce(max(position),0)+1 from intro_queue where male_id=('d3000000-0000-0000-0000-00000000000'||p_male)::uuid),
      now(),now()+interval '3 days') returning id into q;
  delete from notifications where event_id=q;
  insert into notifications(user_id,kind,event_id) values(('d3000000-0000-0000-0000-00000000000'||p_male)::uuid,'intro_delivered',q)
    returning id into n;
  return n;
end $$;
create temp table made(tag text primary key,id uuid);
grant all on made to public;
-- 낮 시각. 알림의 생성 시각(now())과 하루 안에 있어야 한다.
create function pg_temp.day() returns timestamptz language sql as $$
  select case when (now() at time zone 'Asia/Seoul')::time between '08:00' and '20:59' then now()
    else (date_trunc('day',now() at time zone 'Asia/Seoul')+interval '12 hours') at time zone 'Asia/Seoul' end $$;

-- ═══════════ 꺼진 상태 ═══════════
select is((select enabled from member_sms_settings),false,'M1 꺼진 채로 배포된다');
select pg_temp.as_user(1);
select is(my_sms_preference(),'{"allowed": false, "available": false}'::jsonb,'M2 회원 기본값은 받지 않음이고 고를 수 없다');
select throws_ok($$select set_my_sms_preference(true,'member-sms-v1')$$,'PT409','member sms is off','M3 꺼진 동안에는 동의를 받지 않는다');
insert into made values('before',pg_temp.intro(1,2));
select is(enqueue_member_sms(pg_temp.day()),0,'M4 꺼져 있으면 쌓지 않는다');

-- ═══════════ 켜기 ═══════════
select throws_ok($$select admin_set_member_sms(true,'첫 초대')$$,'42501','admin only','M5 회원은 켤 수 없다');
select pg_temp.as_user(9,'aal2');
select throws_ok($$select admin_set_member_sms(true,' ')$$,'22023','reason required','M6 이유가 있어야 켠다');
select lives_ok($$select admin_set_member_sms(true,'첫 초대')$$,'M7 운영자가 켠다');
select is((select note from admin_actions where kind='member_sms' and actor_id='d3000000-0000-0000-0000-000000000009'),
  '켬 — 첫 초대','M8 기록이 남는다');
-- 한 트랜잭션 안의 now()는 같다. 켜기 전과 뒤를 구별하려고 앞 알림을 과거로 옮긴다.
update notifications set created_at=now()-interval '1 hour' where id=(select id from made where tag='before');

-- ═══════════ 회원의 선택 ═══════════
select is(enqueue_member_sms(pg_temp.day()),0,'M9 켜도 고른 회원이 없으면 쌓지 않는다');
select pg_temp.as_user(1);
select is(my_sms_preference()->>'available','true','M10 켜지면 회원이 고를 수 있다');
select throws_ok($$select set_my_sms_preference(true,'old')$$,'22023','explicit consent version required','M11 안내한 버전으로만 동의한다');
select is(set_my_sms_preference(true,'member-sms-v1'),true,'M12 회원이 받기로 고른다');
select is((select count(*)::integer from member_sms_preference_events where user_id='d3000000-0000-0000-0000-000000000001' and allowed),1,
  'M13 동의 기록이 남는다');
select is(enqueue_member_sms(pg_temp.day()),0,'M14 켜기 전에 생긴 소식은 보내지 않는다');

insert into made values('intro',pg_temp.intro(1,4));
select is(enqueue_member_sms((date_trunc('day',now() at time zone 'Asia/Seoul')+interval '7 hours 59 minutes') at time zone 'Asia/Seoul'),0,
  'M15 08시 전에는 쌓지 않는다');
select is(enqueue_member_sms((date_trunc('day',now() at time zone 'Asia/Seoul')+interval '21 hours') at time zone 'Asia/Seoul'),0,
  'M16 21시부터는 쌓지 않는다');
select is(enqueue_member_sms(pg_temp.day()),1,'M17 낮에는 새 소식을 쌓는다');
select is(enqueue_member_sms(pg_temp.day()),0,'M18 같은 소식은 한 번만 쌓는다');
select is((select not_before from member_sms where notification_id=(select id from made where tag='intro')),
  now()+interval '2 minutes','M19 화면을 보고 있을 수 있어 2분을 둔다');
select pg_temp.as_user(3);
select pg_temp.intro(3,2);
select is(enqueue_member_sms(pg_temp.day()),0,'M20 고르지 않은 회원에게는 쌓지 않는다');

-- ═══════════ 발송 ═══════════
select throws_ok($$select * from claim_member_sms(5)$$,'42501','worker only','M21 회원은 발송 대기열을 읽을 수 없다');
select pg_temp.worker();
select is((select count(*)::integer from claim_member_sms(5)),0,'M22 2분이 지나기 전에는 나가지 않는다');
update member_sms set not_before=now();
create temp table claimed as select * from claim_member_sms(5);
select is((select kind||' '||phone from claimed),'intro_delivered +821000009001','M23 보내는 순간에 번호를 읽는다');
select is((select count(*)::integer from claim_member_sms(5)),0,'M24 가져간 문자는 다시 가져가지 않는다');
select is((select finish_member_sms(id,gen_random_uuid(),'submitted') from claimed),false,'M25 임대가 다르면 끝낼 수 없다');
select is((select finish_member_sms(id,lease_token,'failed','429_x',null,true) from claimed),true,'M26 일시 거절은 기록된다');
select is((select state from member_sms),'pending','M27 일시 거절은 다시 시도한다');
update member_sms set not_before=now();
truncate claimed; insert into claimed select * from claim_member_sms(5);
select is((select finish_member_sms(id,lease_token,'submitted',null,'ref-1') from claimed),true,'M28 접수되면 끝난다');
select is((select state||' '||attempts from member_sms),'submitted 2','M29 시도 횟수가 남는다');
select ok(not exists(select 1 from information_schema.columns where table_schema='public' and table_name='member_sms'
  and column_name in ('phone','text','body')),'M30 번호와 본문은 저장하지 않는다');
select pg_temp.as_user(9,'aal2');
select ok(exists(select 1 from jsonb_array_elements(admin_member_news()->'items') i
  where i->>'id'=(select id::text from made where tag='intro') and i->>'sms_sent_at' is not null),'M31 전할 소식에 문자가 나간 것이 보인다');

-- ═══════════ 너무 자주 보내지 않는다 ═══════════
insert into made values('intro2',pg_temp.intro(1,6));
select is(enqueue_member_sms(pg_temp.day()),0,'M32 소개 도착은 20시간에 한 건이다');
-- 낮 시각(day)은 now()와 최대 반나절 차이가 난다. 어느 시각에 돌려도 20시간이 지난 값으로 옮긴다.
update member_sms set created_at=now()-interval '2 days',claimed_at=now()-interval '2 days';
update notifications set created_at=now()-interval '21 hours' where id=(select id from made where tag='intro');
select is(enqueue_member_sms(pg_temp.day()),1,'M33 20시간이 지나면 다음 소개를 알린다');

-- ═══════════ 보내기 직전 확인 ═══════════
update member_sms set not_before=now() where state='pending';
update notifications set read_at=now() where id=(select id from made where tag='intro2');
select pg_temp.worker();
select is((select count(*)::integer from claim_member_sms(5)),0,'M34 회원이 먼저 읽으면 보내지 않는다');
select is((select error_code from member_sms where state='skipped'),'already_handled','M35 건너뛴 이유가 남는다');
update notifications set read_at=null where id=(select id from made where tag='intro2');
update member_sms set state='pending',error_code=null,finished_at=null,not_before=now() where state='skipped';
select pg_temp.as_user(1);
select is(set_my_sms_preference(false,'member-sms-v1'),false,'M36 회원이 끈다');
select is((select error_code from member_sms where state='skipped'),'member_off','M37 기다리던 문자도 바로 취소된다');
select pg_temp.worker();
select is((select count(*)::integer from claim_member_sms(5)),0,'M38 끈 회원에게는 나가지 않는다');

-- ═══════════ 끄기와 탈퇴 ═══════════
select pg_temp.as_user(1);
select set_my_sms_preference(true,'member-sms-v1');
update member_sms set state='pending',error_code=null,finished_at=null,not_before=now() where state='skipped';
select pg_temp.as_user(9,'aal2');
select is((admin_member_sms_status()->>'allowed_members')::integer,1,'M39 받기로 한 회원 수를 본다');
select admin_set_member_sms(false,'점검 중');
select is((select count(*)::integer from member_sms where state='pending'),0,'M40 끄면 기다리던 문자가 취소된다');
select throws_ok($$select admin_set_member_sms(false,'점검 중')$$,'PT409','already set','M41 같은 상태로 두 번 바꾸지 않는다');
select pg_temp.as_user(1);
select is(my_sms_preference(),'{"allowed": true, "available": false}'::jsonb,'M42 꺼진 뒤에도 회원은 철회할 수 있다');
select lives_ok($$select set_my_sms_preference(false,'member-sms-v1')$$,'M43 꺼진 동안에도 철회된다');
update profiles set account_state='withdrawn' where id='d3000000-0000-0000-0000-000000000001';
select is((select count(*)::integer from member_sms_preference_events where user_id='d3000000-0000-0000-0000-000000000001')
  +(select count(*)::integer from member_sms where user_id='d3000000-0000-0000-0000-000000000001'),0,'M44 탈퇴하면 기록을 지운다');

-- ═══════════ 권한 ═══════════
select ok(not has_table_privilege('authenticated','member_sms','select') and not has_table_privilege('authenticated','member_sms_preferences','select')
  and not has_table_privilege('anon','member_sms_settings','select'),'M45 표를 직접 읽을 수 없다');
select ok(not has_function_privilege('authenticated','claim_member_sms(integer)','execute')
  and not has_function_privilege('authenticated','enqueue_member_sms(timestamptz)','execute')
  and not has_function_privilege('anon','my_sms_preference()','execute'),'M46 발송 함수는 회원이 부를 수 없다');
select is((select schedule from cron.job where jobname='member_sms_5m'),'*/5 * * * *','M47 5분마다 살핀다');
select * from finish();
rollback;
