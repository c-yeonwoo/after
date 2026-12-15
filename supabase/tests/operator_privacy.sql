begin;
select no_plan();
insert into auth.users(id,email,role,aud)
select ('dead1500-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,
       'fixture'||i||'@verify.local','authenticated','authenticated' from generate_series(1,32) i;
insert into profiles(id,gender,hub_id,company_email,name,role,created_at)
select id,'female','gangnam',email,'운영검증',case when email='fixture1@verify.local' then 'admin' else 'member' end,now()
from auth.users where id::text like 'dead1500-%';
select ok(not has_function_privilege('authenticated','admin_member_detail_private(uuid)','execute'),'unmasked internal detail cannot be called directly');
select ok(not has_function_privilege('anon','admin_setup_state()','execute'),'guest has no setup access');
set local role authenticated;
set local request.jwt.claims='{"sub":"dead1500-0000-0000-0000-000000000002","aal":"aal2"}';
select throws_ok($$select admin_setup_state()$$,'42501',null,'verified member is not staff');
select throws_ok($$select admin_reveal_email(auth.uid(),'safety')$$,'42501',null,'member may not reveal contact');
set local request.jwt.claims='{"sub":"dead1500-0000-0000-0000-000000000001","aal":"aal1"}';
select lives_ok($$select admin_setup_state()$$,'setup available before MFA');
select is(is_admin(),false,'role alone does not open admin');
select throws_ok($$select * from admin_members()$$,'42501',null,'no private list before MFA');
select throws_ok($$select admin_member_detail(auth.uid())$$,'42501',null,'no detail before MFA');
select throws_ok($$select * from admin_support_requests('open')$$,'42501',null,'no support before MFA');
select throws_ok($$select admin_reveal_email(auth.uid(),'support')$$,'42501',null,'no raw email before MFA');
set local request.jwt.claims='{"sub":"dead1500-0000-0000-0000-000000000001","aal":"aal2"}';
select is((select count(*)::int from admin_members(p_query=>'운영검증')),30,'bounded first page');
select is((select min(total_count)::int from admin_members(p_query=>'운영검증')),32,'total ignores limit');
select is((select count(*)::int from admin_members(p_query=>'운영검증',p_before=>now(),p_before_id=>'dead1500-0000-0000-0000-000000000003')),2,'tied timestamps use id to continue');
select is((select count(*)::int from admin_members(p_query=>'fixture2@verify.local')),1,'full email search');
select ok((select bool_and(to_jsonb(m)::text not like '%verify.local%' and not to_jsonb(m) ? 'photo_url') from admin_members(p_query=>'운영검증') m),'list contains no raw email or photo');
select ok(not (admin_member_detail(auth.uid())->'profile' ? 'company_email'),'detail does not expose email');
select throws_ok($$select admin_reveal_email(auth.uid(),'free text')$$,'22023',null,'reject arbitrary audit notes');
select is(admin_reveal_email('dead1500-0000-0000-0000-000000000002','support'),'fixture2@verify.local','purpose-limited reveal');
reset role;
select is((select count(*)::int from admin_actions where actor_id='dead1500-0000-0000-0000-000000000001' and target_user='dead1500-0000-0000-0000-000000000002' and note='가입 이메일 확인 · 고객 문의'),1,'audit includes actor, subject and fixed purpose');
update profiles set role='member' where id='dead1500-0000-0000-0000-000000000001';
set local role authenticated;
select is(is_admin(),false,'same session loses role on next access');
select * from finish();
rollback;
