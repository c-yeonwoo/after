begin;
select plan(13);
select ok(not has_table_privilege('anon','public.kcp_preview_invites','select'),'invites are private');
select ok(not has_function_privilege('authenticated','public.redeem_kcp_preview(text,text,text)','execute'),'user JWT cannot redeem directly');
select ok(not has_function_privilege('anon','public.has_kcp_preview_session(text)','execute'),'scope lookup is server only');
insert into public.kcp_preview_invites(invite_hash,expires_at) values
  (repeat('1',64),now()+interval '1 hour'),(repeat('2',64),now()-interval '1 second');
select throws_ok($$select public.redeem_kcp_preview(repeat('2',64),repeat('b',64),'2026-11-29.1')$$,
  '42501','preview denied','expired unused invitation');
select throws_ok($$select public.redeem_kcp_preview(repeat('1',64),repeat('b',64),'old')$$,
  'PT409','policy_version_mismatch','outdated consent leaves invitation usable');
select lives_ok($$select public.redeem_kcp_preview(repeat('1',64),repeat('b',64),'2026-11-29.1')$$,'valid invitation grants one session');
select lives_ok($$select public.redeem_kcp_preview(repeat('1',64),repeat('b',64),'2026-11-29.1')$$,'lost response can be retried by the same session');
select throws_ok($$select public.redeem_kcp_preview(repeat('1',64),repeat('c',64),'2026-11-29.1')$$,
  '42501','preview denied','second browser cannot claim a used invitation');
select ok(public.has_kcp_preview_session(repeat('b',64)),'redeemed session is allowed');
select ok(not (public.signup_session_status(repeat('b',64))->>'verified')::boolean,'invitation is not proof of identity');
select public.begin_signup(repeat('c',64),'2026-11-29.1');
select ok(not public.has_kcp_preview_session(repeat('c',64)),'ordinary consent grants no LIVE preview');
select ok((select preview_only from public.signup_sessions where id=(select session_id from public.kcp_preview_invites where invite_hash=repeat('1',64))),'preview cannot provision a member');
delete from public.kcp_preview_invites where invite_hash=repeat('1',64);
select ok(not public.has_kcp_preview_session(repeat('b',64)),'operator revocation also stops ongoing test');
select * from finish();
rollback;
