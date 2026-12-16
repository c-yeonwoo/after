begin;
select no_plan();
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
update app_settings set payments_enabled=false,identity_required=false,admin_mfa_required=false;
update profiles set paused_at=now() where role='member';
create function pg_temp.member(n integer) returns uuid language sql immutable as $$
  select ('81700000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,aud,role,email_confirmed_at,encrypted_password)
select pg_temp.member(n),'pooltest'||n||'@verify.local','authenticated','authenticated',now(),'x' from generate_series(1,7)n;
insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,
 email_verified_at,terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,
 photo_state,photo_paths,created_at)
select pg_temp.member(n),'pooltest'||n||'@verify.local',case when n in(2,3,7) then 'female'::gender else 'male'::gender end,
 'yeouido','회원'||n,'기획','1993-01-01',case when n=4 then 'admin' else 'member' end,
 7,now(),now(),now(),'2026-10-31.1',now(),'approved',array[n||'/1',n||'/2',n||'/3'],now()-(8-n)*interval '1 day'
from generate_series(1,7)n;
create function pg_temp.as_member(n integer) returns text language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',pg_temp.member(n),'role','authenticated','aal','aal2')::text,true)
$$;

-- A metadata string is not authority to hide a real profile from operators.
update auth.users set raw_user_meta_data='{"purpose":"app_store_review"}' where id=pg_temp.member(1);
update auth.users set raw_app_meta_data='{"after_review_account":true}' where id=pg_temp.member(5);
select ok(not has_table_privilege('authenticated','after_matching.legacy_review_members','select'),'legacy roster is private');
select ok(not has_table_privilege('authenticated','after_matching.legacy_review_members','insert'),'members cannot assign review status');
insert into after_matching.legacy_review_members values(pg_temp.member(2));
select ok(not public.meeting_areas_overlap(pg_temp.member(1),pg_temp.member(2)), 'legacy seed excluded without email dependency');
delete from after_matching.legacy_review_members where member_id=pg_temp.member(2);
select ok(not public.meeting_areas_overlap(pg_temp.member(2),pg_temp.member(5)), 'reviewer cannot enter real pool');
select ok(not has_function_privilege('authenticated','after_matching.run_strict_batch()','execute'),'no bypass of shadow worker');
select ok(not has_function_privilege('authenticated','after_matching.admin_curation_targets()','execute'),'unfiltered targets inaccessible');
select ok(not has_function_privilege('anon','public.add_my_intro_preferences(uuid,jsonb,jsonb)','execute'),'anonymous choices forbidden');
set local role authenticated;
select pg_temp.as_member(4);
select is((select count(*)::int from admin_curation_targets() where id=pg_temp.member(5)),0,'reviewer hidden in operations');
select is((select count(*)::int from admin_curation_targets() where id=pg_temp.member(1)),1,'public metadata cannot hide an account');
select set_config('request.jwt.claims',json_build_object('sub',pg_temp.member(4),'role','authenticated','aal','aal1')::text,true);
select throws_ok($$select admin_haru_batch_status()$$,'42501',null,'funnel requires MFA');
select pg_temp.as_member(1);
select throws_ok($$select add_my_intro_preferences(pg_temp.member(2),'{}','{"first_date":["함께 걷기"]}')$$,'42501',null,'never write another account');
select throws_ok($$select add_my_intro_preferences(auth.uid(),'{}','{"contact":["퇴근 후 편하게"]}')$$,'22023',null,'private answers are never public');
select throws_ok($$select add_my_intro_preferences(auth.uid(),'{}','{"first_date":["unapproved"]}')$$,'22023',null,'only enumerated answers');
select lives_ok($$select add_my_intro_preferences(auth.uid(),'{}','{"first_date":["짧게 커피"],"relationship_goal":["천천히 알아가는 연애"]}')$$,'two answers explicitly published');
select throws_ok($$select add_my_intro_preferences(auth.uid(),'{}','{"first_date":["함께 걷기"]}')$$,'PT409',null,'stale tab rejected');
select throws_ok($$select add_my_intro_preferences(auth.uid(),'{"first_date":["짧게 커피"],"relationship_goal":["천천히 알아가는 연애"]}','{"first_date":["함께 걷기"]}')$$,'22023',null,'cannot overwrite through add');
reset role;
select is(after_matching.axis_count(pg_temp.member(1)),2,'published selections analyzed');
update profiles set profile_public_signals=(select profile_public_signals from profiles where id=pg_temp.member(1)) where id in (pg_temp.member(2),pg_temp.member(3));
update profiles set interests=array['산책'] where id in(pg_temp.member(6),pg_temp.member(7));
insert into affinities(from_id,to_id,verdict,created_at) values
 (pg_temp.member(2),pg_temp.member(1),'like',now()-interval '4 days'),
 (pg_temp.member(3),pg_temp.member(1),'like',now()),
 (pg_temp.member(7),pg_temp.member(6),'like',now());
insert into meet_windows(user_id,weekdays,earliest_local) values
 (pg_temp.member(1),'{3}','19:00'), (pg_temp.member(2),'{1}','19:00'), (pg_temp.member(3),'{3}','19:00');
update after_matching.policy set mode='shadow';
select is(after_matching.run_batch(),0,'simulation never dispatches');
select is((select count(*)::int from after_matching.shadow_picks where male_id=pg_temp.member(1)),0,'first choice still blocked on schedule');
select is((select female_id from after_matching.shadow_extras where male_id=pg_temp.member(1) and kind='next'),pg_temp.member(3),'qualified alternative survives');
select is((select kind from after_matching.shadow_extras where male_id=pg_temp.member(6)),'interest','sparse shared interest manual only');
select is((select comparison#>>'{reasons,schedule}' from after_matching.policy),'1','top hold explained');
select is(after_matching.run_batch(),0,'idempotent simulation');
select is((select count(*)::int from after_matching.shadow_extras),2,'one extra per man, no duplicate');
select is((select count(*)::int from intro_queue where male_id in(pg_temp.member(1),pg_temp.member(6))),0,'no live cards');
select is((select count(*)::int from notifications where user_id in(pg_temp.member(1),pg_temp.member(6)) and kind='intro_delivered'),0,'no delivery notifications');
set local role authenticated;
select pg_temp.as_member(4);
select is(admin_haru_batch_status()#>>'{funnel,population,male,eligible}','2','review account excluded from eligible count');
select is(admin_haru_batch_status()#>>'{funnel,pool}','3','all three new likes');
select is(admin_curation_recommendations(pg_temp.member(1))#>>'{items,1,shadow_extra}','next','operator can identify alternative');
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{items,0,shadow_extra}','interest','operator knows why to review');
reset role;
update after_matching.policy set last_run=now()-interval '21 minutes';
set local role authenticated;
select pg_temp.as_member(4);
select ok(admin_curation_recommendations(pg_temp.member(6))#>>'{items,0,shadow_extra}' is null,'stale indicator removed');
reset role;
insert into profile_interview_drafts(user_id,data) values
  (pg_temp.member(7),'{"version":3,"stage":"preview","choices":{},"publicIds":[]}');
update profiles set profile_story='{"version":3,"sections":[{"question":"어떤 하루였나요?","answer":"새 소개글"}]}' where id=pg_temp.member(7);
select ok(after_matching.review_basis(pg_temp.member(6),pg_temp.member(7)) is null,'old interests hidden by a new story are not evidence');
update profiles set profile_story=null where id=pg_temp.member(7);
insert into events(user_id,name,props) values(pg_temp.member(6),'intro_queue_expired',
  jsonb_build_object('female_id',pg_temp.member(7)));
select after_matching.run_batch();
select ok(not exists(select from curation_recommendations where male_id=pg_temp.member(6)),'expired pairs are not counted in the batch');
select is(after_matching.funnel()->>'known','1','expired like is counted under prior introductions');
delete from events where user_id=pg_temp.member(6) and name='intro_queue_expired';
update profiles set profile_public_signals='{"first_date":["함께 걷기"]}' where id in(pg_temp.member(6),pg_temp.member(7));
select after_matching.run_batch();
select is((select kind from after_matching.shadow_extras where male_id=pg_temp.member(6)),'one_axis','one public commonality supports manual review');
update profiles set paused_at=now() where id=pg_temp.member(7);
select ok(not exists(select from after_matching.shadow_extras where male_id=pg_temp.member(6)), 'pause clears review selection');
update profiles set paused_at=null where id=pg_temp.member(7);
insert into intro_exclusions(user_lo,user_hi,reason) values(pg_temp.member(6),pg_temp.member(7),'test');
select after_matching.run_batch();
select ok(not exists(select from after_matching.shadow_extras where male_id=pg_temp.member(6)), 'excluded pair never appears');
delete from intro_exclusions where user_lo=pg_temp.member(6);
set local role authenticated;
select pg_temp.as_member(7);
select lives_ok($$select set_my_meeting_areas('jongno',array['jongno'])$$,'select different area');
reset role;
select ok(not meeting_areas_overlap(pg_temp.member(6),pg_temp.member(7)), 'no implied travel');
select after_matching.run_batch();
select is(after_matching.funnel()->>'area','1','a non-overlapping like is counted under area');
select ok(not exists(select from after_matching.shadow_extras where male_id=pg_temp.member(6)), 'no manual suggestion outside shared areas');
set local role authenticated;
select pg_temp.as_member(6);
select lives_ok($$select set_my_meeting_areas('yeouido',array['yeouido','jongno'])$$,'member allows a shared area');
reset role;
select ok(meeting_areas_overlap(pg_temp.member(6),pg_temp.member(7)), 'different primary areas can meet at a shared location');
update after_matching.policy set mode='live';
select is(after_matching.run_batch(),0,'live rule unchanged, no fall-through to simulated alternatives');
select is((select count(*)::int from after_matching.shadow_extras),0,'simulation cleared on mode exit');
select * from finish();
rollback;
