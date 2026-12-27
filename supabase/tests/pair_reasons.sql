-- 소개 이유: 쌍마다 한 문장, 보이기 전에 쓰고, 공개 글이 바뀌면 숨긴다.
begin;
select plan(57);

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('5a000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid $$;
create function pg_temp.act(n integer) returns void language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub',pg_temp.id(n),'role','authenticated','aal','aal2')::text,true),
    set_config('role','authenticated',true) $$;
create function pg_temp.source(m integer,f integer) returns text language sql as $$
  select admin_pair_reason_detail(pg_temp.id(m),pg_temp.id(f))->>'source' $$;
create function pg_temp.listed(m integer,f integer) returns text language sql as $$
  select i->>'status' from jsonb_array_elements(admin_pair_reasons(pg_temp.id(m))->'items') i
   where i->>'male_id'=pg_temp.id(m)::text and i->>'female_id'=pg_temp.id(f)::text $$;

update app_settings set identity_required=false,payments_enabled=false;
update profiles set paused_at=now() where paused_at is null and role='member';

-- 1·2 남성, 3·4 여성, 9 운영자. 남성 2 는 사진 심사 전이다.
insert into auth.users(id,email,aud,role,email_confirmed_at,encrypted_password)
select pg_temp.id(n),'reason-'||n||'@verify.local','authenticated','authenticated',now(),'x' from unnest(array[1,2,3,4,9]) n;
insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,email_verified_at,
  terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,photo_paths,headline,intro)
select pg_temp.id(n),'reason-'||n||'@verify.local',case when n in(3,4) then 'female'::gender else 'male'::gender end,
  'gangnam','회원'||n,'직업'||n,'1993-01-01',case when n=9 then 'admin' else 'member' end,7,now(),now(),now(),'2026-10-31.1',now(),
  array[pg_temp.id(n)||'/1.png',pg_temp.id(n)||'/2.png',pg_temp.id(n)||'/3.png'],'제목'||n,'소개글'||n
from unnest(array[1,2,3,4,9]) n;
update profiles set photo_state='approved',photo_reviewed_at=now() where id in(pg_temp.id(1),pg_temp.id(3),pg_temp.id(4),pg_temp.id(9));

-- ─────────── 권한 ───────────
select ok(not has_table_privilege('authenticated','pair_reasons','select,insert,update,delete')
  and not has_table_privilege('anon','pair_reasons','select,insert,update,delete'),'회원은 이유 표를 직접 읽거나 쓸 수 없다');
select ok(not has_function_privilege('anon','admin_pair_reasons(uuid,integer)','execute')
  and not has_function_privilege('anon','admin_pair_reason_detail(uuid,uuid)','execute')
  and not has_function_privilege('anon','admin_pair_reason_progress(uuid[])','execute')
  and not has_function_privilege('anon','admin_save_pair_reason(uuid,uuid,text,text)','execute'),'로그인하지 않으면 부를 수 없다');
select ok(not has_function_privilege('authenticated','viewer_pair_reason(uuid)','execute')
  and not has_function_privilege('authenticated','current_pair_reason(uuid,uuid)','execute')
  and not has_function_privilege('authenticated','pair_reason_pairs(uuid[])','execute')
  and not has_function_privilege('authenticated','pair_reason_person(profiles)','execute')
  and not has_function_privilege('authenticated','store_pair_reason(uuid,uuid,text,text,text)','execute'),'안쪽 함수로 아무 쌍이나 물어볼 수 없다');
select pg_temp.act(3);
select throws_ok($$select admin_pair_reasons()$$,'42501',null,'회원은 목록을 볼 수 없다');
select throws_ok($$select admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(3))$$,'42501',null,'회원은 다른 쌍의 글을 볼 수 없다');
select throws_ok($$select * from admin_pair_reason_progress(array[pg_temp.id(1)])$$,'42501',null,'회원은 진행 수를 볼 수 없다');
select throws_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(3),'문장','x')$$,'42501',null,'회원은 이유를 쓸 수 없다');
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.id(9),'role','authenticated','aal','aal1')::text,true);
select throws_ok($$select admin_pair_reasons()$$,'42501',null,'운영자도 2단계 인증 뒤에만 볼 수 있다');

-- ─────────── 보이기 전에 쓴다 ───────────
select pg_temp.act(9);
select is(admin_pair_reasons()-'items','{"ready":0,"stale":0,"missing":4}'::jsonb,'호감이 없어도 네 쌍이 모두 쓸 대상이다');
select is(pg_temp.listed(2,3),'missing','사진 심사 전인 회원도 미리 쓸 수 있다');
select results_eq($$select ready,total from admin_pair_reason_progress(array[pg_temp.id(2)])$$,$$values (0,2)$$,'사진 심사 화면에 0/2 로 보인다');
select is(jsonb_array_length(admin_pair_reasons(null,0)->'items'),0,'건수만 물을 수 있다');
select throws_ok($$select admin_pair_reasons(null,501)$$,'22023',null,'한 번에 읽는 양을 제한한다');
select lives_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(3),'  두 분 다 저녁 산책을   적으셨어요. ',pg_temp.source(1,3))$$,'호감도 발송도 없이 쓸 수 있다');
select is(pg_temp.listed(1,3),'ready','쓴 쌍은 작성됨으로 바뀐다');
select throws_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),repeat('가',121),pg_temp.source(1,4))$$,'22023',null,'120자를 넘길 수 없다');
select throws_ok($$select admin_save_pair_reason(pg_temp.id(3),pg_temp.id(1),'뒤집힌 쌍','x')$$,'P0002',null,'성별이 뒤집힌 쌍은 없다');
select throws_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),'읽지 않은 글로 쓴 문장','x')$$,'PT409',null,'읽은 글과 지금 글이 다르면 저장하지 않는다');
reset role;
select is((select note from admin_actions where actor_id=pg_temp.id(9) and kind='set_queue_reason'),'소개 이유 작성','감사 기록에는 문장을 남기지 않는다');

-- ─────────── 여성의 첫 카드 ───────────
select pg_temp.act(3);
select is(next_candidate_with_evidence()->>'id',pg_temp.id(1)::text,'여성에게 승인된 남성이 보인다');
select is(next_candidate_with_evidence()#>>'{evidence,reason}','두 분 다 저녁 산책을 적으셨어요.','여성의 첫 카드에 운영자가 쓴 이유가 보인다');
select is(next_candidate_with_evidence()#>>'{evidence,source}','curated','출처는 운영자 이유다');
select is(next_candidate_with_evidence()#>>'{evidence,reason_origin}','operator','쓴 사람이 운영팀임을 구분한다');
select is(home_state_v2()#>>'{viewer_intro_reason}','두 분 다 저녁 산책을 적으셨어요.','홈 편지에도 같은 문장이 보인다');
select is(home_state_v2()#>>'{intro_evidence,reason}','두 분 다 저녁 산책을 적으셨어요.','홈 프로필에도 같은 문장이 보인다');
select lives_ok($$select save_intro_priority(pg_temp.id(3),'coffee')$$,'취향을 고른다');
reset role;
update profiles set profile_public_signals='{"first_date":["짧게 커피"]}' where id=pg_temp.id(1);

-- ─────────── 공개 글이 바뀌면 숨긴다 ───────────
select pg_temp.act(3);
select is(home_state_v2()#>>'{intro_evidence,source}','priority','글이 바뀌면 운영자 이유 대신 규칙으로 찾은 이유가 보인다');
select ok(not (home_state_v2()->'intro_evidence' ? 'reason_origin'),'규칙으로 찾은 이유에는 쓴 사람이 없다');
select pg_temp.act(9);
select is(pg_temp.listed(1,3),'stale','운영자에게는 재확인 필요로 보인다');
select is((admin_pair_reasons(null,1)#>>'{items,0,status}'),'stale','재확인할 쌍이 맨 위에 온다');
select ok((admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(3))->>'male_changed')::boolean
  and not (admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(3))->>'female_changed')::boolean,'누구의 글이 바뀌었는지 알려 준다');
select results_eq($$select ready,total from admin_pair_reason_progress(array[pg_temp.id(1)])$$,$$values (0,2)$$,'숨긴 이유는 쓴 것으로 세지 않는다');
select lives_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(3),'두 분 다 저녁 산책을 적으셨어요.',pg_temp.source(1,3))$$,'같은 문장을 다시 확인한다');
reset role;
select is((select note from admin_actions where actor_id=pg_temp.id(9) and kind='set_queue_reason' and note like '%다시 확인'),'소개 이유 다시 확인','다시 확인한 기록이 남는다');
select pg_temp.act(3);
select is(home_state_v2()#>>'{intro_evidence,source}','curated','운영자 이유가 고른 취향의 고정 문구보다 먼저다');
select is(home_state_v2()->>'viewer_intro_reason','두 분 다 저녁 산책을 적으셨어요.','편지도 운영자 이유를 먼저 보여 준다');

-- ─────────── 남성 카드 ───────────
reset role;
insert into affinities(from_id,to_id,verdict) values(pg_temp.id(3),pg_temp.id(1),'like'),(pg_temp.id(4),pg_temp.id(2),'pass');
select pg_temp.act(9);
select ok(pg_temp.listed(2,4) is null,'여성이 넘긴 쌍은 쓰지 않는다');
select is(admin_set_queue(pg_temp.id(1),array[pg_temp.id(3)],'시험'),1,'카드를 보낸다');
select is((select reason from admin_queue(pg_temp.id(1))),'두 분 다 저녁 산책을 적으셨어요.','보낼 때 이유가 이미 붙어 있다');
select pg_temp.act(1);
select is((select reason from intro_teaser()),'두 분 다 저녁 산책을 적으셨어요.','남성도 같은 문장을 읽는다');
select is(intro_teaser_with_evidence()#>>'{evidence,reason_origin}','operator','남성 미리보기도 쓴 사람을 구분한다');
select results_eq($$select reason,reason_origin from open_intro()$$,$$values ('두 분 다 저녁 산책을 적으셨어요.'::text,'operator'::text)$$,'열면 문장과 쓴 사람이 함께 남는다');
reset role;
update profiles set intro='새로 쓴 소개글이에요.' where id=pg_temp.id(3);
select pg_temp.act(1);
select is(home_state_v2()#>>'{intro_evidence,reason}','두 분 다 저녁 산책을 적으셨어요.','이미 연 소개는 당시 문장을 유지한다');
select is(home_state_v2()->>'viewer_intro_reason','두 분 다 저녁 산책을 적으셨어요.','홈의 이유도 당시 문장이다');
select pg_temp.act(3);
select is((select reason_origin from intros where female_id=pg_temp.id(3)),'operator','여성은 만남 요청에서 쓴 사람을 읽을 수 있다');
select pg_temp.act(9);
select ok(pg_temp.listed(1,3) is null,'이미 연 쌍은 목록에서 빠진다');
select throws_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(3),'늦게 쓴 문장',pg_temp.source(1,3))$$,'PT409',null,'이미 연 소개의 문장은 바꿀 수 없다');

-- ─────────── 원래 답과 초안 ───────────
reset role;
insert into profile_interview_drafts(user_id,data) values(pg_temp.id(4),
  '{"version":3,"stage":"preview","publicIds":["answer:daily_life"],"answers":{"daily_life":"저는 퇴근하면 한강을 걸어요.","getting_closer":"비공개로 둔 답이에요."},"story":{"version":3,"headline":"한강을 걷는 저녁","sections":[{"id":"daily_life","question":"퇴근 후에는?","answer":"퇴근 후 한강을 걸어요."}]}}');
update profiles set profile_story='{"version":3,"headline":"한강을 걷는 저녁","sections":[{"id":"daily_life","question":"퇴근 후에는?","answer":"퇴근 후 한강을 걸어요."}]}',
  evening_note='저는 퇴근하면 한강을 걸어요.',known_as='비공개로 둔 답이에요.' where id=pg_temp.id(4);
select pg_temp.act(9);
select is(admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(4))#>'{female,answers}',
  '[{"id":"daily_life","text":"저는 퇴근하면 한강을 걸어요.","verified":true}]'::jsonb,'회원이 공개하기로 고른 원래 답만 보인다');
select is(admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(4))#>'{male,answers}','[]'::jsonb,'예전 방식의 프로필에는 비교할 답이 없다');
select lives_ok($$select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),'초안',pg_temp.source(1,4))$$,'이유를 쓴다');
reset role;
update pair_reasons set origin='reviewed' where female_id=pg_temp.id(4);
update profiles set profile_story=jsonb_set(profile_story,'{publishedRevision}','9') where id=pg_temp.id(4);
select is((select count(*)::integer from current_pair_reason(pg_temp.id(1),pg_temp.id(4))),1,'같은 글을 다시 게시하면 이유를 유지한다');
update profiles set evening_note=null where id=pg_temp.id(4);
select is((select count(*)::integer from current_pair_reason(pg_temp.id(1),pg_temp.id(4))),0,'공개 글이 같아도 원래 답을 거두면 이유를 숨긴다');
select pg_temp.act(9);
select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),'초안을 고친 문장',pg_temp.source(1,4));
select is(admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(4))->>'origin','reviewed','초안을 고쳐도 운영팀이 쓴 글로 바뀌지 않는다');
select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),' ',pg_temp.source(1,4));
select is(pg_temp.listed(1,4),'missing','비우면 지워진다');
select admin_save_pair_reason(pg_temp.id(1),pg_temp.id(4),'새로 쓴 문장',pg_temp.source(1,4));
select is(admin_pair_reason_detail(pg_temp.id(1),pg_temp.id(4))->>'origin','operator','지우고 새로 쓰면 운영팀이 쓴 이유다');

-- ─────────── 탈퇴 ───────────
reset role;
update profiles set account_state='withdrawn' where id=pg_temp.id(1);
select is((select count(*)::integer from pair_reasons where male_id=pg_temp.id(1)),0,'탈퇴하면 이유를 지운다');
select ok((select reason is null and reason_origin is null from intros where male_id=pg_temp.id(1)),'소개에 남은 사본도 지운다');

select * from finish();
rollback;
