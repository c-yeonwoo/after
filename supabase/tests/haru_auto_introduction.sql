begin;
select no_plan();
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
update app_settings set payments_enabled=false,identity_required=false,admin_mfa_required=false;
update profiles set paused_at=now() where role='member';
create function pg_temp.member(n integer) returns uuid language sql immutable as $$
  select ('81600000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,aud,role,email_confirmed_at,encrypted_password)
select pg_temp.member(n),'rank'||n||'@verify.local','authenticated','authenticated',now(),'x' from generate_series(1,7)n;
insert into profiles(id,company_email,gender,hub_id,name,job,birth,role,onboarding_step,
 email_verified_at,terms_agreed_at,privacy_agreed_at,agreed_policy_version,phone_verified_at,
 photo_state,photo_paths,created_at)
select pg_temp.member(n),'rank'||n||'@verify.local',case when n in(2,3,7) then 'female'::gender else 'male'::gender end,
 'yeouido','회원'||n,'기획','1993-01-01',case when n=4 then 'admin' else 'member' end,
 7,now(),now(),now(),'2026-10-31.1',now(),'approved',array[n||'/1',n||'/2',n||'/3'],now()-(8-n)*interval '1 day'
from generate_series(1,7)n;
create function pg_temp.as_member(n integer) returns text language sql as $$
 select set_config('request.jwt.claims',json_build_object('sub',pg_temp.member(n),'role','authenticated','aal','aal2')::text,true)
$$;
create temp table signal_test_data(draft jsonb,conditions jsonb);
insert into signal_test_data values ('{"version":3,"stage":"preview","sourceRevision":1,"storySourceRevision":1,
 "answers":{"daily_life":"퇴근 후에는 가볍게 산책해요."},
 "choices":{"first_date":["짧게 커피","함께 걷기"],"relationship_goal":["결혼도 생각하는 연애"],"care":["혼자 쉴 시간 존중하기"],"contact":["퇴근 후 편하게"]},
 "publicIds":["answer:daily_life","choice:first_date:0","choice:relationship_goal:2","choice:care:2","choice:contact:2"],
 "story":{"version":3,"headline":"함께 나누고 싶은 편안한 일상","summary":"퇴근 후에는 동네를 천천히 걸으며 하루를 정리해요.","sections":[{"id":"daily_life","questionId":"daily_life_v1","questionVersion":1,"question":"퇴근 후에는 어떻게 보내세요?","answer":"퇴근 후에는 동네를 천천히 걸으며 하루를 정리해요."}],"conversationHooks":[],"publishedRevision":0}}',
 '{"name":"검증 회원","birth":"1993-01-01","job":"기획자","photos":["p/a","p/b","p/c"],"smoking":"none","drinking":"rare","mbti":"","religion":""}');
grant select,update on signal_test_data to authenticated;
-- Simulate new published profiles without invoking a provider.
update profiles set onboarding_step=4 where id in (pg_temp.member(3),pg_temp.member(6));
select is((select mode from after_matching.policy),'off','install never opens automated delivery');
select ok(not has_schema_privilege('authenticated','after_matching','USAGE'),'matching features are private');
select ok(not has_function_privilege('authenticated','after_matching.run_batch()','execute'),'worker is not callable by a member');
select ok(not has_function_privilege('anon','after_matching.run_batch()','execute'),'no public worker');
select is((select count(*)::int from cron.job where jobname='curation_recommendations_15m' and command like '%after_matching.run_batch%'),1,'single scheduled worker');
set local role authenticated;
select pg_temp.as_member(3);
select is(save_profile_interview_draft((select draft from signal_test_data),0),1::bigint,'woman saves a private draft');
reset role;
select is((select count(*)::int from after_matching.profile_features where member_id=pg_temp.member(3)),0,'no draft analysis');
set local role authenticated;
select pg_temp.as_member(3);
select lives_ok($$select publish_profile_interview_v3(1,(select conditions from signal_test_data))$$,'woman confirms public facts');
select pg_temp.as_member(6);
select is(save_profile_interview_draft((select draft from signal_test_data),0),1::bigint,'man saves a draft');
select lives_ok($$select publish_profile_interview_v3(1,(select conditions from signal_test_data))$$,'man publishes');
select throws_ok($$select admin_haru_batch_status()$$,'42501',null,'ordinary member cannot see shadow counts');
select ok(not has_function_privilege('anon','admin_haru_batch_status()','execute'),'anonymous access to staff summary denied');
select throws_ok($$select admin_curation_recommendations(pg_temp.member(6))$$,'42501',null,'ordinary member cannot read recommendations');
reset role;
-- Simulate the separate photo approval and completion of signup.
update profiles set onboarding_step=7,photo_state='approved' where id in (pg_temp.member(3),pg_temp.member(6));
select is((select signals from after_matching.profile_features where member_id=pg_temp.member(3)),
  array['care:혼자 쉴 시간 존중하기','first_date:짧게 커피','relationship_goal:결혼도 생각하는 연애'],'only three approved facts, no contact rhythm or hidden option');
select is((select dimensions from after_matching.compare(pg_temp.member(3),pg_temp.member(6))),3,'identical public axes counted once');
update profiles set profile_public_signals='{"first_date":["가벼운 술자리"],"relationship_goal":["아직 알아가는 중"]}' where id in(pg_temp.member(1),pg_temp.member(2));
insert into meet_windows(user_id,weekdays,earliest_local) values
  (pg_temp.member(1),'{2}','19:00'),(pg_temp.member(2),'{2}','20:00'),
  (pg_temp.member(3),'{5}','19:00'),(pg_temp.member(6),'{2}','19:00');
set local role authenticated;
select pg_temp.as_member(3);
select is(next_candidate_with_evidence()->>'id',pg_temp.member(6)::text,'first female introduction ranks fit above older signup');
select is((select id from next_candidate()),pg_temp.member(6),'refresh pins first person');
select is(next_candidate_with_evidence()#>>'{evidence,source}','shared','woman reads evidence on the same card');
insert into affinities(from_id,to_id,verdict) values(auth.uid(),pg_temp.member(6),'like');
select pg_temp.as_member(2);
insert into affinities(from_id,to_id,verdict) values(auth.uid(),pg_temp.member(6),'like');
reset role;
select is(after_matching.run_batch(),0,'off computes without publishing');
select is((select count(*)::int from curation_recommendations where male_id=pg_temp.member(6)),2,'mismatch remains available for review');
select is((select female_id from after_matching.ranked(pg_temp.member(6)) limit 1),pg_temp.member(3),'relationship and first-date preference beat weekday alone');
select is(after_matching.decision(pg_temp.member(6),pg_temp.member(2)),'goal','conflicting goals require review');
select is(after_matching.decision(pg_temp.member(6),pg_temp.member(3)),'schedule','known conflict requires review, not exclusion');
update meet_windows set weekdays='{2,5}' where user_id=pg_temp.member(3);
update after_matching.policy set mode='shadow';
select is(after_matching.run_batch(),0,'shadow never delivers');
select is((select ready from after_matching.policy),1,'shadow identifies one pair');
select is(after_matching.run_batch(),0,'repeat shadow is still silent');
select is((select count(*)::int from after_matching.shadow_picks),1,'only the last shadow shortlist is retained');
select is((select count(*)::int from notifications where user_id=pg_temp.member(6) and kind='intro_delivered'),0,'no shadow notification');
select ok(not exists(select 1 from after_matching.issued where male_id=pg_temp.member(6)),'simulation is not a prior delivery');
select is((select count(*)::int from intro_queue where male_id=pg_temp.member(6)),0,'shadow leaves queue empty');
set local role authenticated;
select pg_temp.as_member(4);
select is(admin_haru_batch_status()->>'mode','shadow','batch mode available before choosing a member');
select is(admin_haru_batch_status()->>'delivered','0','no simulated delivery counted as real');
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{items,0,shadow_pick}','true','exact shadow candidate marked');
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{items,1,shadow_pick}','false','runner-up not marked');
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{automatic,decision}','ready','authorized admin sees the same decision');
reset role;
update after_matching.policy set last_run=now()-interval '21 minutes';
set local role authenticated;
select pg_temp.as_member(4);
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{items,0,shadow_pick}','false','stale shadow tag disappears');
reset role;
update after_matching.policy set mode='live';
insert into events(user_id,name,props) values(pg_temp.member(6),'intro_queue_expired',
  jsonb_build_object('female_id',pg_temp.member(3)));
select is(after_matching.decision(pg_temp.member(6),pg_temp.member(3)),'previous','a historical expiry counts before the delivery ledger existed');
select is(after_matching.run_batch(),0,'an expired card cannot be sent again, even after migration');
select is((select count(*)::int from after_matching.shadow_picks),0,'old shadow result cleared when the mode changes');
delete from events where user_id=pg_temp.member(6) and name='intro_queue_expired';
update profiles set privacy_agreed_at=null where id=pg_temp.member(6);
select is(after_matching.run_batch(),0,'withdrawal of required consent prevents delivery');
update profiles set privacy_agreed_at=now() where id=pg_temp.member(6);
update profiles set paused_at=now() where id=pg_temp.member(3);
select is(after_matching.run_batch(),0,'pause after ranking prevents delivery');
update profiles set paused_at=null where id=pg_temp.member(3);
insert into intro_exclusions(user_lo,user_hi,reason) values(pg_temp.member(3),pg_temp.member(6),'qa');
select is(after_matching.run_batch(),0,'block after ranking prevents delivery');
delete from intro_exclusions where user_lo=pg_temp.member(3) and user_hi=pg_temp.member(6);
update profiles set profile_public_signals='{"first_date":["짧게 커피"]}' where id=pg_temp.member(3);
select is(after_matching.run_batch(),0,'removing approval removes evidence on the next batch');
select is((select dimensions from after_matching.compare(pg_temp.member(6),pg_temp.member(3))),1,'stale features not used');
update profiles set profile_public_signals=approved_profile_signals((select draft from signal_test_data)) where id=pg_temp.member(3);
set local role authenticated;
select pg_temp.as_member(4);
select is(admin_curation_recommendations(pg_temp.member(6))#>>'{automatic,mode}','live','admin read is not a dispatch');
reset role;
select is((select count(*)::int from intro_queue where male_id=pg_temp.member(6)),0,'no card on read');
insert into first_intro_checks(member_id,stage,next_check_at,operator_id)
  values(pg_temp.member(6),'curation',now()+interval '1 hour',pg_temp.member(4));
select is(after_matching.decision(pg_temp.member(6),pg_temp.member(3)),'review','the operator owns this check');
select is(after_matching.run_batch(),0,'scheduled human check delays automatic delivery');
delete from first_intro_checks where member_id=pg_temp.member(6);
select is(after_matching.run_batch(),1,'one strong liked pair automatically delivered');
select is(after_matching.run_batch(),0,'repeated job is idempotent');
select is((select count(*)::int from notifications where user_id=pg_temp.member(6) and kind='intro_delivered'),1,'one in-app notification');
select is((select count(*)::int from tickets where user_id=pg_temp.member(6)),0,'no ticket before deliberate open');
select is((select count(*)::int from intros where male_id=pg_temp.member(6)),0,'no automatic opening or mutual consent');
select is((select female_id from next_openable_card(pg_temp.member(6))),pg_temp.member(3),'only the strongest eligible card');
select ok((select curated_by is null from intro_queue where male_id=pg_temp.member(6)),'automatic delivery is not credited to a human');
insert into meet_places(id,hub_id,name,station,kind,active) values
 (pg_temp.member(90),'yeouido','가상 카페','여의도','cafe',true);
set local role authenticated;
select pg_temp.as_member(6);
select is(intro_teaser_with_evidence()#>>'{evidence,source}','shared','male teaser cites public facts');
select ok(not(intro_teaser_with_evidence() ?| array['name','id','female_id','photo_paths','profile_story']),'locked profile stays anonymous');
select is((select female_id from open_intro()),pg_temp.member(3),'explicit beta open is linked to liked woman');
select is((select female_id from open_intro()),pg_temp.member(3),'opening twice returns same introduction');
reset role;
select is((select count(*)::int from tickets where user_id=pg_temp.member(6) and kind='intro' and price_krw=0),1,'one free ticket on explicit open');
select is(after_matching.run_batch(),0,'does not stack a second card during an active introduction');
create temp table first_pair as select id from intros where male_id=pg_temp.member(6) and female_id=pg_temp.member(3);
grant select on first_pair to authenticated;
-- Follow one couple through the exact authorized chat writes. Rewind only
-- these synthetic rows afterwards so the legacy form path is tested as well.
savepoint before_haru;
update app_settings set assistant_chat_enabled=true, assistant_schedule_enabled=true, assistant_memory_enabled=true;
set local role authenticated;
select pg_temp.as_member(6);
select assistant_manager_consent(true,'haru-openai-v3');
select lives_ok($$select haru_coordinate(auth.uid(),'request',jsonb_build_object(
  'target',(select id from first_pair),'paid',false,'policy',true,'place','여의도역 근처',
  'slots',jsonb_build_array((date_trunc('week',now() at time zone 'Asia/Seoul')+interval '8 days 19 hours') at time zone 'Asia/Seoul')
))$$,'Haru proposes the reviewed time and place for the man');
reset role;
create temp table haru_meet as select id from meetings where intro_id=(select id from first_pair);
grant select on haru_meet to authenticated;
set local role authenticated;
select pg_temp.as_member(3);
select assistant_manager_consent(true,'haru-openai-v3');
select lives_ok($$select haru_coordinate(auth.uid(),'accept',jsonb_build_object('target',id,
  'slot',0,'at',proposed_slots[1],'place',proposed_place_name,'policy',true)) from meetings where id=(select id from haru_meet)$$,'Haru accepts only the exact slot confirmed by the woman');
reset role;
select ok((select confirmed_at is not null from meetings where id=(select id from haru_meet)),'chat action confirmed the real meeting row');
update meetings set confirmed_at=now()-interval '1 day',scheduled_at=now()+interval '90 minutes',proposed_slots=array[now()+interval '90 minutes'],
 private_opens_at=now()-interval '1 hour' where id=(select id from haru_meet);
-- Both attendance replies took place before the two-hour cut-off. Moving
-- the schedule resets both acknowledgements, so set their earlier timestamps separately.
update meetings set male_attendance_at=now()-interval '3 hours',female_attendance_at=now()-interval '3 hours'
 where id=(select id from haru_meet);
select meeting_lifecycle_tick();
select meeting_lifecycle_tick();
select is((select count(*) from notifications where kind='haru_before_date' and meeting_id=(select id from haru_meet)),2::bigint,'both get one private prep reminder');
update meetings set confirmed_at=now()-interval '4 days',scheduled_at=now()-interval '2 days', private_opens_at=now()-interval '3 days' where id=(select id from haru_meet);
select meeting_lifecycle_tick();
select is((select count(*) from notifications where kind='feedback_due' and meeting_id=(select id from haru_meet)),2::bigint,'after the date both get the feedback prompt');
set local role authenticated;
select pg_temp.as_member(6);
select is(home_state_v2()#>>'{haru_followup,state}','review','Haru prompts for my own review');
select haru_coordinate(auth.uid(),'review',jsonb_build_object('target',(select id from haru_meet),'result','again','again',true,'choice','slow'));
select pg_temp.as_member(3);
select is(my_second_date((select id from haru_meet)),null::jsonb,'one-sided answer remains private in chat flow');
select is(home_state_v2()#>>'{haru_followup,state}','review','other member sees only an independent question');
select haru_coordinate(auth.uid(),'review',jsonb_build_object('target',(select id from haru_meet),'result','again','again',true,'choice','depth'));
select is(home_state_v2()#>>'{haru_followup,state}','mutual','mutual interest opens second schedule on home');
select haru_coordinate(auth.uid(),'second_propose',jsonb_build_object('target',(select id from haru_meet),'revision',1,'at',now()+interval '9 days','place','가상 카페'));
select pg_temp.as_member(6);
select throws_ok($$select haru_coordinate(auth.uid(),'second_accept',jsonb_build_object('target',(select id from haru_meet),'revision',1))$$,'PT409',null,'stale chat cannot confirm a changed second date');
select haru_coordinate(auth.uid(),'second_accept',jsonb_build_object('target',(select id from haru_meet),'revision',2));
select is(home_state_v2()#>>'{haru_followup,state}','confirmed','mutual second date confirmed after actual approval');
reset role;
update profiles set profile_public_signals='{"closeness":["생각을 깊이 나눌 때"]}' where id=pg_temp.member(5);
update profiles set profile_public_signals='{"relationship_goal":["천천히 알아가는 연애"]}' where id=pg_temp.member(7);
set local role authenticated;
select pg_temp.as_member(3);
-- If home already presented someone while awaiting the review, preserve that
-- card. The new priority takes effect for the next *unseen* person.
select is(next_candidate_with_evidence()->>'id',pg_temp.member(1)::text,'do not replace an already-presented introduction');
select haru_coordinate(auth.uid(),'skip',jsonb_build_object('target',pg_temp.member(1)));
select is(next_candidate_with_evidence()->>'id',pg_temp.member(5)::text,'private depth preference orders her next candidate');
select is(next_candidate_with_evidence()#>>'{evidence,quote}','생각을 깊이 나눌 때','evidence quotes only a public choice');
select pg_temp.as_member(6);
reset role;
select alike(feedback_intro_reason(pg_temp.member(7)),'지난 만남 후 서두르지%', 'his reasoning is grounded in pace preference');
rollback to savepoint before_haru;
release savepoint before_haru;
set local role authenticated;
select pg_temp.as_member(6);
select lives_ok($$select request_meeting((select id from first_pair),
 array[(date_trunc('week',now() at time zone 'Asia/Seoul')+interval '8 days 19 hours') at time zone 'Asia/Seoul'],
 pg_temp.member(90),null)$$,'man explicitly requests an available slot');
select pg_temp.as_member(3);
select lives_ok($$select accept_meeting_slot((select id from meetings where intro_id=(select id from first_pair)),0)$$,'woman confirms the slot herself');
reset role;
select ok(member_meeting_hold(pg_temp.member(6)) and member_meeting_hold(pg_temp.member(3)),'hold both sides through meeting day');
select is(after_matching.run_batch(),0,'no new auto introductions during hold');
-- Simulate elapsed time, leaving all normal guards enabled.
update meetings set confirmed_at=now()-interval '4 days',scheduled_at=now()-interval '2 days', private_opens_at=now()-interval '3 days'
 where intro_id=(select id from first_pair);
create temp table first_date as select id from meetings where intro_id=(select id from first_pair);
grant select on first_date to authenticated;
set local role authenticated;
select pg_temp.as_member(6);
select lives_ok($$select submit_feedback_with_preference((select id from first_date),true,'friend','walk','합성 비공개 의견')$$,'man selects walking for next introduction');
select pg_temp.as_member(3);
select is((select count(*)::int from feedbacks where meeting_id=(select id from first_date)),0,'other person cannot see his feedback');
select lives_ok($$select submit_feedback_with_preference((select id from first_date),true,'friend','meal')$$,'woman selects a meal for next introduction');
reset role;
update profiles set profile_public_signals='{"first_date":["식사하며 대화"]}' where id=pg_temp.member(5);
update profiles set profile_public_signals='{"first_date":["함께 걷기"],"relationship_goal":["결혼도 생각하는 연애"],"care":["혼자 쉴 시간 존중하기"]}' where id=pg_temp.member(7);
set local role authenticated;
select pg_temp.as_member(3);
select is(next_candidate_with_evidence()->>'id',pg_temp.member(5)::text,'her next person reflects the meal preference');
select is(next_candidate_with_evidence()#>>'{evidence,priority_origin}','feedback','female next reason names feedback');
select pg_temp.as_member(7);
insert into affinities(from_id,to_id,verdict) values(auth.uid(),pg_temp.member(6),'like');
reset role;
select is(after_matching.run_batch(),1,'new eligible like delivers after the meeting and reviews');
set local role authenticated;
select pg_temp.as_member(6);
select is(intro_teaser_with_evidence()#>>'{evidence,priority_origin}','feedback','male next reason names feedback');
select ok(intro_teaser_with_evidence()::text not like '%합성 비공개 의견%','private review is never in the reason');
select pg_temp.as_member(4);
select admin_set_queue(pg_temp.member(6),'{}'::uuid[],'검수 중');
reset role;
select is(after_matching.run_batch(),0,'auto does not resend the removed card');
select ok(not exists(select 1 from after_matching.ranked(pg_temp.member(6)) where female_id=pg_temp.member(7)),
  'a removed card cannot block a fresh recommendation');
select is((select count(*)::int from ai_runs where user_id in(pg_temp.member(3),pg_temp.member(6))),0,'no model call needed');
update profiles set account_state='withdrawn' where id=pg_temp.member(7);
select ok(not exists(select 1 from after_matching.profile_features where member_id=pg_temp.member(7)),'withdrawal clears derived signals');
select ok(not exists(select 1 from after_matching.issued where female_id=pg_temp.member(7)),'withdrawal clears pairing ledger');
select * from finish();
rollback;
