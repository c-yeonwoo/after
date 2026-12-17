begin;
select no_plan();
select set_config('request.jwt.claims','{"role":"service_role","aal":"aal2"}',true);
create function pg_temp.uid(n integer) returns uuid language sql immutable as $$
  select ('90000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.as_member(n integer) returns text language sql as $$
  select set_config('request.jwt.claims',json_build_object('sub',pg_temp.uid(n),'role','authenticated')::text,true)
$$;
insert into auth.users(id,email,aud,role,email_confirmed_at) select pg_temp.uid(n),'date'||n||'@verify.local','authenticated','authenticated',now() from generate_series(1,12)n;
insert into profiles(id,company_email,gender,name,hub_id,role)
select pg_temp.uid(n),'date'||n||'@verify.local',case when n%2=0 then 'female'::gender else 'male'::gender end,'QA','gangnam','member' from generate_series(1,12)n;
insert into intros(id,male_id,female_id,closed_at,outcome)
select pg_temp.uid(100+n),pg_temp.uid(n*2-1),pg_temp.uid(n*2),now()-interval '5 days','ticket_used' from generate_series(1,6)n;
insert into tickets(id,user_id,state,kind,price_krw,intro_id,used_at)
select pg_temp.uid(200+n),pg_temp.uid(n*2-1),'used','meeting',0,pg_temp.uid(100+n),now()-interval '5 days' from generate_series(1,6)n;
insert into meetings(id,intro_id,ticket_id,confirmed_at,scheduled_at,private_opens_at,place_name)
select pg_temp.uid(300+n),pg_temp.uid(100+n),pg_temp.uid(200+n),now()-interval '5 days',now()-interval '2 days',now()-interval '3 days','카페' from generate_series(1,6)n;
insert into meet_windows(user_id,weekdays,earliest_local) values(pg_temp.uid(1),array[2,4]::smallint[],'18:30'),(pg_temp.uid(2),array[4,5]::smallint[],'19:30');
create function pg_temp.answer(meeting integer, choice text, fit text default null) returns uuid language sql as $$
 select public.submit_date_review(pg_temp.uid(meeting),choice<>'noshow',choice,choice='again',fit)
$$;

set local role authenticated;
select pg_temp.as_member(2);
select public.save_intro_priority(auth.uid(),'slow');
select pg_temp.answer(301,'again','yes');
select is(home_state_v2()->>'intro_priority','slow','omitting a choice retains existing priority');
select is(home_state_v2()->>'haru_followup',null::text,'my positive review never hints at an unanswered opt-in');
select public.save_intro_priority(auth.uid(),'any');
select is(home_state_v2()->>'intro_priority','any','explicit reset remains possible');
select is(my_second_date(pg_temp.uid(301)),null::jsonb,'woman sees identical neutral state on one-sided opt-in');
select pg_temp.as_member(1);
select is(my_second_date(pg_temp.uid(301)),null::jsonb,'man cannot see her positive answer beforehand');
select is((select count(*) from feedbacks where meeting_id=pg_temp.uid(301)),0::bigint,'partner cannot read feedback');
select ok(not exists(select 1 from my_notifications() where kind='second_date_update'),'unilateral interest sends no notice');
select throws_ok('select * from public.date_review_choices','42501',null,'cannot read private choices directly');
select throws_ok('select * from public.second_dates','42501',null,'cannot read other couples directly');
select pg_temp.answer(301,'again','partly');
select ok(my_second_date(pg_temp.uid(301)) is not null,'mutual positive opens plan');
select is(home_state_v2()#>>'{haru_followup,state}','mutual','both interested opens the home follow-up');
select ok(not (my_second_date(pg_temp.uid(301)) ?| array['reasonFit','arrange','body']),'schedule contains no private answers');
select is(extract(isodow from ((my_second_date(pg_temp.uid(301))->>'proposedAt')::timestamptz at time zone 'Asia/Seoul')),4::numeric,'shared Thursday selected');
select is(((my_second_date(pg_temp.uid(301))->>'proposedAt')::timestamptz at time zone 'Asia/Seoul')::time,'19:30'::time,'later availability respected');
select pg_temp.answer(301,'again','partly');
select throws_ok($$select pg_temp.answer(301,'again','no')$$,'PT409',null,'cannot silently change submitted review');
select public.respond_second_date(pg_temp.uid(301),1,'accept');
select is(my_second_date(pg_temp.uid(301))->>'confirmed','false','one accept cannot confirm date');
select pg_temp.as_member(2);
select public.respond_second_date(pg_temp.uid(301),1,'propose',now()+interval '7 days','공원 입구');
select is(my_second_date(pg_temp.uid(301))->>'mine','true','proposer accepts their own proposal');
select pg_temp.as_member(1);
select is(my_second_date(pg_temp.uid(301))->>'mine','false','previous acceptance reset when details change');
select throws_ok($$select public.respond_second_date(pg_temp.uid(301),1,'accept')$$,'PT409',null,'stale proposal cannot confirm');
select public.respond_second_date(pg_temp.uid(301),2,'accept');
select public.respond_second_date(pg_temp.uid(301),2,'accept');
select is(my_second_date(pg_temp.uid(301))->>'confirmed','true','same alternative accepted by both');
select is(my_second_date(pg_temp.uid(301))->>'place','공원 입구','confirmed place is current proposal');
select pg_temp.as_member(3);
select is(my_second_date(pg_temp.uid(301)),null::jsonb,'unrelated account gets no plan');
select throws_ok($$select public.respond_second_date(pg_temp.uid(301),2,'accept')$$,'42501',null,'outsider cannot change plan');
select pg_temp.answer(302,'again','no');
select pg_temp.as_member(4);
select pg_temp.answer(302,'friend','yes');
select is(my_second_date(pg_temp.uid(302)),null::jsonb,'male yes / female no stays private');
select pg_temp.as_member(6);
select pg_temp.answer(303,'again');
select pg_temp.as_member(5);
select pg_temp.answer(303,'undecided','unsure');
select is(my_second_date(pg_temp.uid(303)),null::jsonb,'female yes / male undecided stays private');
select pg_temp.as_member(7);
select public.submit_meeting_feedback(pg_temp.uid(304),true,'again');
select pg_temp.as_member(8);
select pg_temp.answer(304,'again');
select is(my_second_date(pg_temp.uid(304)),null::jsonb,'legacy private yes cannot opt anyone in');
select pg_temp.as_member(7);
select throws_ok($$select pg_temp.answer(304,'again')$$,'PT409',null,'legacy feedback cannot be retrospectively enrolled');
select pg_temp.as_member(9);
select pg_temp.answer(305,'again');
select pg_temp.as_member(10);
select pg_temp.answer(305,'noshow');
select is(my_second_date(pg_temp.uid(305)),null::jsonb,'no-show stays in original report flow');
select pg_temp.as_member(11);
select pg_temp.answer(306,'again');
select pg_temp.as_member(12);
select pg_temp.answer(306,'again');
select is(my_second_date(pg_temp.uid(306))->>'proposedAt',null::text,'no overlap never invents a date');
select throws_ok($$select public.respond_second_date(pg_temp.uid(306),1,'accept')$$,'PT409',null,'cannot accept an unspecified time');
select ok(my_second_date(pg_temp.uid(306)) is not null,'male first / female second opens schedule without availability');
reset role;
insert into intros(id,male_id,female_id,closed_at,outcome) values(pg_temp.uid(120),pg_temp.uid(1),pg_temp.uid(12),now(),'ticket_used');
insert into tickets(id,user_id,state,kind,price_krw,intro_id,used_at)
values(pg_temp.uid(220),pg_temp.uid(1),'used','meeting',0,pg_temp.uid(120),now());
select throws_ok($$insert into meetings(id,intro_id,ticket_id,confirmed_at,scheduled_at,private_opens_at)
  values(pg_temp.uid(320),pg_temp.uid(120),pg_temp.uid(220),now(),now()+interval '7 days',now())$$,
  '23505',null,'first date cannot take a confirmed second-date time');
insert into meetings(id,intro_id,ticket_id,confirmed_at,scheduled_at,private_opens_at)
values(pg_temp.uid(320),pg_temp.uid(120),pg_temp.uid(220),now(),now()+interval '8 days',now());
set local role authenticated;
select pg_temp.as_member(11);
select public.respond_second_date(pg_temp.uid(306),1,'propose',now()+interval '8 days','도서관');
select pg_temp.as_member(12);
select throws_ok($$select public.respond_second_date(pg_temp.uid(306),2,'accept')$$,
  '23505',null,'second date cannot take a confirmed first-date time');
select pg_temp.as_member(2);
select public.respond_second_date(pg_temp.uid(301),2,'close');
select is(my_second_date(pg_temp.uid(301))->>'closed','true','either person can cancel');
reset role;
select is((select count(*) from second_dates where meeting_id between pg_temp.uid(301) and pg_temp.uid(306)),2::bigint,'one plan per mutual pair');
select is((select count(*) from notifications where kind='second_date_update' and meeting_id=pg_temp.uid(301) and event_version='second-date:opened'),2::bigint,'exactly one mutual notice per person');
select is((select count(*) from notifications where kind='second_date_update' and meeting_id in(pg_temp.uid(302),pg_temp.uid(303),pg_temp.uid(304),pg_temp.uid(305))),0::bigint,'negative, legacy and no-show pairs generate no notices');
select is((select reason_fit from date_review_choices c join feedbacks f on c.feedback_id=f.id where f.author_id=pg_temp.uid(1)),'partly','private post-date assessment persists');
select public.exclude_pair(pg_temp.uid(11),pg_temp.uid(12),'blocked');
set local role authenticated;
select pg_temp.as_member(11);
select is(my_second_date(pg_temp.uid(306)),null::jsonb,'blocked pair cannot read the shared plan');
select throws_ok($$select public.respond_second_date(pg_temp.uid(306),2,'accept')$$,'42501',null,'blocked pair cannot coordinate');
select * from finish();
rollback;
