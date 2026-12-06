begin;
select plan(12);
update public.app_settings set identity_required=false where id;
insert into public.kcp_preview_invites(invite_hash,expires_at,signup_phone_hash)
values (repeat('8',64),now()+interval '1 hour',extensions.hmac('+821088800001',repeat('8',64),'sha256')),
       (repeat('d',64),now()+interval '1 hour',extensions.hmac('+821088800001',repeat('d',64),'sha256')),
       (repeat('9',64),now()+interval '1 hour',null);
select public.redeem_kcp_preview(repeat('8',64),repeat('a',64),'2026-11-29.1');
select public.redeem_kcp_preview(repeat('9',64),repeat('b',64),'2026-11-29.1');
set local role service_role;
select is((public.signup_session_status(repeat('a',64))->>'verified')::boolean,false,'Edge can check the actual capability before provider lookup');
reset role;
select ok(public.kcp_signup_invited(repeat('a',64)),'designated token admits this browser');
select ok(not public.kcp_signup_invited(repeat('b',64)),'identity-only invitation is unchanged');
select throws_ok($$select public.redeem_kcp_preview(repeat('8',64),repeat('c',64),'2026-11-29.1')$$,
 '42501','preview denied','another browser cannot redeem the same invitation');
select public.redeem_kcp_preview(repeat('d',64),repeat('e',64),'2026-11-29.1');
select public.start_signup_identity(repeat('e',64),'av88000000000000000000000000000001');
select public.finish_signup_identity(repeat('e',64),'av88000000000000000000000000000001','female','1994-02-15','+821088800002','di88-other');
select throws_ok($$select public.signup_account_phone(repeat('e',64))$$,
 '42501','signup identity required','valid adult receipt for a different phone cannot open an account');
select public.start_signup_identity(repeat('a',64),'av88000000000000000000000000000002');
select public.finish_signup_identity(repeat('a',64),'av88000000000000000000000000000002','female','1994-02-15','+821088800001','di88-target');
update public.kcp_preview_invites set expires_at=now()-interval '1 second' where invite_hash=repeat('8',64);
select ok(not public.has_kcp_preview_session(repeat('a',64)),'expired enrollment cannot start another verification');
select throws_ok($$select public.signup_account_phone(repeat('a',64))$$,'42501','signup identity required','expired invite cannot provision even its verified phone');
update public.kcp_preview_invites set expires_at=now()+interval '1 hour' where invite_hash=repeat('8',64);
select is(public.signup_account_phone(repeat('a',64)),'+821088800001','matching phone may be provisioned while public rollout is off');
insert into auth.users(id,phone,phone_confirmed_at,aud,role,raw_app_meta_data)
values ('88000000-0000-0000-0000-000000000001','821088800001',now(),'authenticated','authenticated','{"after_phone_signup":true}');
set local role authenticated;
set local request.jwt.claims='{"sub":"88000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok($$select public.create_signup_profile(repeat('b',64),'undecided')$$,'42501','signup unavailable','normal preview cannot claim a profile');
select is((public.create_signup_profile(repeat('a',64),'undecided')).id,'88000000-0000-0000-0000-000000000001'::uuid,'enrollment creates the matching profile');
select is((public.create_signup_profile(repeat('a',64),'undecided')).id,'88000000-0000-0000-0000-000000000001'::uuid,'lost claim response returns the same profile');
reset role;
select ok(not public.carrier_identity_required() and not public.kcp_signup_invited(repeat('a',64)), 'receipt is spent and public mode is unchanged');
select * from finish();
rollback;
