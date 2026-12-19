begin;
select no_plan();
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
update app_settings set payments_enabled=false,identity_required=false,admin_mfa_required=false;
update profiles set paused_at=now() where role='member';
create function pg_temp.member(n integer) returns uuid language sql immutable as $$
  select ('81619000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,aud,role,email_confirmed_at,encrypted_password)
select pg_temp.member(n),'criteria'||n||'@verify.local','authenticated','authenticated',now(),'x' from generate_series(1,7)n;
insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,
 email_verified_at,terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,
 photo_state,photo_paths,created_at)
select pg_temp.member(n),'criteria'||n||'@verify.local',case when n in(2,3,7) then 'female'::gender else 'male'::gender end,
 'yeouido','회원'||n,'기획','1993-01-01',case when n=4 then 'admin' else 'member' end,
 7,now(),now(),now(),'2026-10-31.1',now(),'approved',array[n||'/1',n||'/2',n||'/3'],now()-(8-n)*interval '1 day'
from generate_series(1,7)n;
create function pg_temp.as_member(n integer) returns text language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',pg_temp.member(n),'role','authenticated','aal','aal2')::text,true)
$$;

update profiles set smoking=case when id=pg_temp.member(1) then 'yes' else 'none' end,
 drinking='rare',birth=case when id in (pg_temp.member(3),pg_temp.member(6)) then date '1999-01-01' else date '1993-01-01' end
 where id in (select pg_temp.member(n) from generate_series(1,7)n) and role='member';
select ok(not has_function_privilege('anon','public.my_intro_criteria(uuid)','execute'),'no guest reads');
select ok(not has_function_privilege('anon','public.save_intro_criteria(uuid,bigint,jsonb,jsonb,text[],boolean)','execute'),'no guest writes');
select ok(not has_table_privilege('authenticated','after_matching.intake','select'),'answers are not accessible to members');
select ok(not has_function_privilege('authenticated','after_matching.preference_fit(uuid,uuid)','execute'),'no direct private score');
set local role authenticated;
select pg_temp.as_member(2);
select is(my_intro_criteria(auth.uid())->'wants','{}'::jsonb,'unanswered by default');
select throws_ok($$select my_intro_criteria(pg_temp.member(3))$$,'42501',null,'a changed session cannot read another owner');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{}','{"age":"older"}','{age,age}',true)$$,'22023',null,'no duplicate hard flags');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{"care":"unknown"}','{}','{}',true)$$,'22023',null,'no free text');
select throws_ok($$select save_intro_criteria(pg_temp.member(3),0,'{}','{}','{}',true)$$,'42501',null,'cannot impersonate');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{}','{"age":"older"}','{}',false)$$,'22023',null,'must opt in');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{"religion":"none"}','{}','{}',true)$$,'22023',null,'no retired data');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{"care":null}','{}','{}',true)$$,'22023',null,'no implicit null');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{}','{"style":"neat"}','{style}',true)$$,'22023',null,'no arbitrary appearance exclusions');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{}','{}','{age}',true)$$,'22023',null,'cannot require unanswered value');
select is(save_intro_criteria(auth.uid(),0,'{"exercise":"enjoy"}','{"age":"younger","smoking":"none"}','{}',true)->>'revision','1','woman saves wishes');
select throws_ok($$select save_intro_criteria(auth.uid(),0,'{}','{}','{}',true)$$,'PT409',null,'stale writes rejected');
select is((select id from next_candidate()),pg_temp.member(6),'woman sees aligned candidate first');
select is((select id from next_candidate()),pg_temp.member(6),'soft preference keeps the same impression');
select pg_temp.as_member(6);
select is(my_intro_criteria(auth.uid())->'traits','{}'::jsonb,'no other members answers');
select is(save_intro_criteria(auth.uid(),0,'{"nightlife":"quiet"}','{"age":"same","drinking":"light"}','{}',true)->>'revision','1','man saves own criteria');
select pg_temp.as_member(2);
insert into affinities(from_id,to_id,verdict) values(auth.uid(),pg_temp.member(6),'like');
select pg_temp.as_member(3);
insert into affinities(from_id,to_id,verdict) values(auth.uid(),pg_temp.member(6),'like');
reset role;
select curation_recommendation_tick(pg_temp.member(6));
select is((select count(*)::integer from after_matching.ranked(pg_temp.member(6))),2,'soft misses are never excluded');
select ok(not exists(select from after_matching.intake where owner_id=pg_temp.member(7)),'no unrequested write');
select is(after_matching.preference_fit(pg_temp.member(2),pg_temp.member(6)),2,'age direction and declared smoking scored');
set local role authenticated;
select pg_temp.as_member(2);
select save_intro_criteria(auth.uid(),1,'{"exercise":"enjoy"}','{"smoking":"none"}','{smoking}',true);
reset role;
select is((select female_id from after_matching.ranked(pg_temp.member(6)) limit 1),pg_temp.member(3),'man sees same age first on an equal public score');
select is(after_matching.decision(pg_temp.member(1),pg_temp.member(2)),'ineligible','strict guard rechecked');
set local role authenticated;
select pg_temp.as_member(6);
select save_intro_criteria(auth.uid(),1,'{"nightlife":"quiet"}','{"exercise":"enjoy"}','{exercise}',true);
reset role;
select is((select count(*)::integer from after_matching.ranked(pg_temp.member(6))),1,'unknown cannot satisfy confirmed requirement');
select is((select female_id from after_matching.ranked(pg_temp.member(6)) limit 1),pg_temp.member(2),'stale snapshot reordered on read');
select ok(after_matching.blocked(pg_temp.member(3),pg_temp.member(6)),'other direction protected too');
select throws_ok($$insert into intro_queue(male_id,female_id,position) values(pg_temp.member(6),pg_temp.member(3),1)$$,'23514',null,'operator cannot bypass private boundaries');
select ok(not exists(select from public.intro_exclusions where user_lo=pg_temp.member(3)),'criteria do not become permanent exclusions');
insert into intro_queue(male_id,female_id,position,delivered_at,expires_at) values(pg_temp.member(6),pg_temp.member(2),1,now(),now()+interval '4 hours');
set local role authenticated;
select pg_temp.as_member(2);
reset role;
savepoint revise_profile;
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
update profiles set smoking='yes' where id=pg_temp.member(6);
select is((select count(*)::int from intro_queue where male_id=pg_temp.member(6)),0,'editing a public smoking fact releases an incompatible card');
rollback to revise_profile;
savepoint open_card;
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
update profiles set profile_public_signals='{"care":["혼자 쉴 시간 존중하기"],"first_date":["함께 걷기"]}' where id=pg_temp.member(6);
update profiles set profile_public_signals='{"care":["혼자 쉴 시간 존중하기"],"first_date":["짧게 커피"]}' where id=pg_temp.member(2);
set local role authenticated;
select pg_temp.as_member(6);
select ok(not (intro_teaser_with_evidence()->'evidence' ? 'talking_point'),'teaser includes no hidden signals');
select is((select female_id from open_intro()),pg_temp.member(2),'eligible pair opens');
select save_intro_criteria(auth.uid(),2,'{}','{"exercise":"not_for_me"}','{exercise}',true);
reset role;
select ok(exists(select from intros where male_id=pg_temp.member(6) and closed_at is null),'new must never cancels an open introduction');
select ok((public.intro_reason_evidence(pg_temp.member(2),null)->>'talking_point') like '%편한 자리%', 'an open pair gets a question from public signals');
rollback to open_card;
set local role authenticated;
select pg_temp.as_member(2);
select save_intro_criteria(auth.uid(),2,'{}','{}','{}',false);
select is(my_intro_criteria(auth.uid())->'wants','{}'::jsonb,'reset removes both sides');
select is(my_intro_criteria(auth.uid())->>'confirmedAt',null::text,'no reminder after deletion');
select throws_ok($$select save_intro_criteria(auth.uid(),2,'{"exercise":"enjoy"}','{}','{}',true)$$,'PT409',null,'stale tab cannot resurrect answers');
reset role;
select is((select count(*)::int from intro_queue where male_id=pg_temp.member(6)),0,'unopened incompatible card released');
update after_matching.intake set confirmed_at=now()-interval '91 days' where owner_id=pg_temp.member(6);
set local role authenticated;
select pg_temp.as_member(6);
select is(my_intro_criteria(auth.uid())->>'due','true','remind the owner after 90 days');
select save_intro_criteria(auth.uid(),2,'{}','{}','{}',false);
reset role;
select ok(not after_matching.blocked(pg_temp.member(3),pg_temp.member(6)),'reset restores future eligibility');
select is(after_matching.talking_point('{}','{}'),null::text,'no speculation on missing facts');
select ok(after_matching.talking_point('{"first_date":["짧게 커피"]}','{"first_date":["함께 걷기"]}') like '%처음%', 'only published differences prompt a question');
update profiles set account_state='withdrawn' where id=pg_temp.member(6);
select ok(not exists(select from after_matching.intake where owner_id=pg_temp.member(6)),'withdrawal removes row');
select * from finish();
rollback;
