-- 같은 여성을 두 남성에게 동시에 보내지 않고, 열지 않은 소개를 여성에게 알리고, 보낸 순간을 남긴다.
begin;
select plan(37);

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('7d000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.act(n integer) returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub',pg_temp.id(n),'role','authenticated','aal','aal2')::text,true),
    set_config('role','authenticated',true) $$;
create function pg_temp.sent(m integer,f integer) returns boolean language sql as $$
  select exists(select 1 from intro_queue where male_id=pg_temp.id(m) and female_id=pg_temp.id(f) and delivered_at is not null) $$;

update app_settings set identity_required=false,payments_enabled=false;
update profiles set paused_at=now() where paused_at is null and role='member';

-- 1·2 남성, 3·4 여성, 9 운영자.
insert into auth.users(id,email,aud,role,email_confirmed_at,encrypted_password)
select pg_temp.id(n),'rules-'||n||'@verify.local','authenticated','authenticated',now(),'x' from unnest(array[1,2,3,4,9]) n;
insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,email_verified_at,
  terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,photo_paths,headline,intro)
select pg_temp.id(n),'rules-'||n||'@verify.local',case when n in(3,4) then 'female'::gender else 'male'::gender end,
  'gangnam','회원'||n,'직업'||n,'1993-01-01',case when n=9 then 'admin' else 'member' end,7,now(),now(),now(),'2026-10-31.1',now(),
  array[pg_temp.id(n)||'/1.png',pg_temp.id(n)||'/2.png',pg_temp.id(n)||'/3.png'],'제목'||n,'소개글'||n
from unnest(array[1,2,3,4,9]) n;
update profiles set photo_state='approved',photo_reviewed_at=now() where id in(select pg_temp.id(n) from unnest(array[1,2,3,4,9]) n);
insert into affinities(from_id,to_id,verdict) values
  (pg_temp.id(3),pg_temp.id(1),'like'),(pg_temp.id(3),pg_temp.id(2),'like'),(pg_temp.id(4),pg_temp.id(2),'like');

select ok(not has_function_privilege('authenticated','woman_in_another_intro(uuid,uuid)','execute')
  and not has_function_privilege('authenticated','man_can_receive_intro(uuid)','execute')
  and not has_function_privilege('anon','admin_like_pool(uuid)','execute')
  and not has_function_privilege('anon','admin_queue(uuid)','execute'),'안쪽 함수와 운영자 함수는 밖에서 부를 수 없다');
select ok(not has_table_privilege('authenticated','after_matching.delivery_records','select')
  and not has_table_privilege('anon','after_matching.delivery_records','select'),'전달 기록은 회원이 읽을 수 없다');

-- ─────────── 동시에 보내지 않기 ───────────
select pg_temp.act(9);
select lives_ok($$select admin_set_queue(pg_temp.id(1),array[pg_temp.id(3)],'첫 소개')$$,'첫 남성에게 보낸다');
reset role;
select ok(pg_temp.sent(1,3),'여성 3 은 남성 1 에게 전달됐다');
select pg_temp.act(9);
select is((select in_another_intro from admin_like_pool(pg_temp.id(2)) where id=pg_temp.id(3)),true,'다른 남성의 후보 목록에 진행 중으로 보인다');
select is((select in_another_intro from admin_like_pool(pg_temp.id(2)) where id=pg_temp.id(4)),false,'진행 중이 아닌 여성은 표시하지 않는다');
select lives_ok($$select admin_set_queue(pg_temp.id(2),array[pg_temp.id(3)],'미리 담기')$$,'진행 중인 여성도 큐에는 담을 수 있다');
select is((select in_another_intro from admin_queue(pg_temp.id(2))),true,'운영자에게 앞 소개를 기다리는 카드로 보인다');
reset role;
select ok(not pg_temp.sent(2,3),'같은 여성을 두 남성에게 동시에 보내지 않는다');
select is(promote_intro_queue(pg_temp.id(2)),0,'예약 작업이 다시 불러도 보내지 않는다');

select pg_temp.act(9);
select lives_ok($$select admin_set_queue(pg_temp.id(2),array[pg_temp.id(3),pg_temp.id(4)],'뒤 카드 추가')$$,'뒤에 다른 여성을 담는다');
reset role;
select ok(not pg_temp.sent(2,3) and pg_temp.sent(2,4),'막힌 카드는 건너뛰고 다음 카드를 보낸다');
delete from intro_queue where male_id=pg_temp.id(2) and female_id=pg_temp.id(4);

-- 남성 1 이 더는 열 수 없는 카드는 그 여성을 묶지 않는다.
insert into intro_exclusions(user_lo,user_hi,reason) values(least(pg_temp.id(1),pg_temp.id(3)),greatest(pg_temp.id(1),pg_temp.id(3)),'blocked');
select is(woman_in_another_intro(pg_temp.id(2),pg_temp.id(3)),false,'서로 제외한 쌍의 카드는 세지 않는다');
delete from intro_exclusions where user_lo=least(pg_temp.id(1),pg_temp.id(3)) and user_hi=greatest(pg_temp.id(1),pg_temp.id(3));
-- 쉬는 중이어도 받은 카드는 열 수 있다.
update profiles set paused_at=now() where id=pg_temp.id(1);
select is(woman_in_another_intro(pg_temp.id(2),pg_temp.id(3)),true,'쉬는 남성이 받은 카드는 계속 센다');
update profiles set paused_at=null where id=pg_temp.id(1);

-- 남성 1 이 열면 진행 중인 소개가 된다.
update intro_queue set opened_at=now() where male_id=pg_temp.id(1) and female_id=pg_temp.id(3);
insert into intros(male_id,female_id) values(pg_temp.id(1),pg_temp.id(3));
select is(promote_intro_queue(pg_temp.id(2)),0,'연 소개가 진행되는 동안에도 보내지 않는다');
-- 약속이 살아 있는 동안에는 3주가 지나도 진행 중이고, 약속 날이 지나 소개가 닫히면 끝난다.
insert into tickets(id,user_id,state,kind,price_krw,intro_id,used_at)
select pg_temp.id(50),male_id,'used','meeting',0,id,now()-interval '20 days' from intros where male_id=pg_temp.id(1);
insert into meetings(intro_id,ticket_id,confirmed_at,scheduled_at,private_opens_at)
select id,pg_temp.id(50),now()-interval '19 days',now()+interval '1 day',now() from intros where male_id=pg_temp.id(1);
update intros set opened_at=now()-interval '22 days' where male_id=pg_temp.id(1);
select is(woman_in_another_intro(pg_temp.id(2),pg_temp.id(3)),true,'약속이 남아 있으면 3주가 지나도 진행 중이다');
update meetings set scheduled_at=now()-interval '2 days' where intro_id in(select id from intros where male_id=pg_temp.id(1));
select lives_ok($$select release_past_meeting_introductions()$$,'약속 날이 지나면 소개를 닫는다');
select ok((select completed_at is null and cancelled_at is null from meetings where intro_id in(select id from intros where male_id=pg_temp.id(1))),'아무도 만났다고 적지 않았다');
select is(woman_in_another_intro(pg_temp.id(2),pg_temp.id(3)),false,'그래도 다음 소개는 막지 않는다');
select ok(pg_temp.sent(2,3),'같은 작업이 기다리던 카드를 바로 보낸다');
delete from meetings where intro_id in(select id from intros where male_id=pg_temp.id(1));
delete from tickets where id=pg_temp.id(50);
delete from after_matching.delivery_records where male_id=pg_temp.id(2);
update intro_queue set delivered_at=null,expires_at=null where male_id=pg_temp.id(2);
update intros set opened_at=now()-interval '22 days',closed_at=null,outcome=null where male_id=pg_temp.id(1);
select is(woman_in_another_intro(pg_temp.id(2),pg_temp.id(3)),false,'열고 3주 동안 아무 일이 없으면 묶어 두지 않는다');
update intros set opened_at=now(),closed_at=now(),outcome='passed' where male_id=pg_temp.id(1);
select is(promote_intro_queue(pg_temp.id(2)),1,'앞 소개가 끝나면 보낸다');
select ok(pg_temp.sent(2,3),'대기하던 카드가 나갔다');

-- ─────────── 보낸 순간의 기록 ───────────
select is((select count(*) from after_matching.delivery_records where female_id=pg_temp.id(3)),2::bigint,'보낸 카드마다 한 줄씩 남는다');
select ok((select score is not null and not automatic and other_candidates>=higher_scored
  from after_matching.delivery_records where male_id=pg_temp.id(2) and female_id=pg_temp.id(3)),'점수와 누가 골랐는지가 남는다');
select is((select reason_origin from after_matching.delivery_records where male_id=pg_temp.id(2) and female_id=pg_temp.id(3)),null,'이유를 쓰지 않았으면 비워 둔다');

-- ─────────── 열지 않은 소개 ───────────
update intro_queue set expires_at=now()-interval '1 minute' where male_id=pg_temp.id(2) and female_id=pg_temp.id(3);
select is(expire_intro_queue(),1,'3주가 지난 카드를 지운다');
select is((select count(*) from notifications where user_id=pg_temp.id(3) and kind='intro_unopened'),1::bigint,'여성에게 한 번 알린다');
select is((select payload->>'counterpart_id' from notifications where user_id=pg_temp.id(3) and kind='intro_unopened'),pg_temp.id(2)::text,'누구의 소개였는지 담는다');
select is((select count(*) from notifications where user_id=pg_temp.id(2) and kind='intro_unopened'),0::bigint,'열지 않은 남성에게는 보내지 않는다');
select is(expire_intro_queue(),0,'다시 돌아도 할 일이 없다');
select pg_temp.act(9);
select ok((select unopened_at is not null from admin_like_pool(pg_temp.id(2)) where id=pg_temp.id(3)),'운영자 화면에 되돌아온 호감으로 보인다');
select lives_ok($$select admin_set_queue(pg_temp.id(2),array[pg_temp.id(3)],'다시 보내기')$$,'운영자가 같은 쌍을 다시 보낼 수 있다');
reset role;
select ok(pg_temp.sent(2,3),'다시 보낸 카드가 전달됐다');

-- 차단한 쌍은 알리지 않는다.
insert into intro_exclusions(user_lo,user_hi,reason) values(least(pg_temp.id(2),pg_temp.id(3)),greatest(pg_temp.id(2),pg_temp.id(3)),'blocked');
update intro_queue set expires_at=now()-interval '1 minute' where male_id=pg_temp.id(2) and female_id=pg_temp.id(3);
select lives_ok($$select expire_intro_queue()$$,'차단한 쌍의 카드도 정리한다');
select is((select count(*) from notifications where user_id=pg_temp.id(3) and kind='intro_unopened'),1::bigint,'차단한 상대를 다시 알리지 않는다');

-- 탈퇴하면 기록도 지운다.
update profiles set account_state='withdrawn' where id=pg_temp.id(3);
select is((select count(*) from after_matching.delivery_records where female_id=pg_temp.id(3)),0::bigint,'탈퇴한 회원의 전달 기록을 지운다');

select * from finish();
rollback;
