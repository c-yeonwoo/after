-- NULL keeps all existing device invites strictly verification-only.
-- The Edge callback checks this public, capability-scoped status before fetching a carrier result.
grant execute on function public.signup_session_status(text) to service_role;
alter table public.kcp_preview_invites add column signup_phone_hash bytea
  check (signup_phone_hash is null or octet_length(signup_phone_hash)=32);

create function public.kcp_signup_phone_matches(p_session uuid,p_phone text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.kcp_preview_invites i where i.session_id=p_session
    and i.expires_at>now() and p_phone ~ '^\+82[0-9]{9,10}$'
    and i.signup_phone_hash=extensions.hmac(p_phone,i.invite_hash,'sha256'))
$$;
revoke all on function public.kcp_signup_phone_matches(uuid,text) from public,anon,authenticated;
grant execute on function public.kcp_signup_phone_matches(uuid,text) to service_role;

-- Used only after a browser redeems an unguessable, single-session invitation.
create function public.kcp_signup_invited(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.kcp_preview_invites i join public.signup_sessions s on s.id=i.session_id
    where s.token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and s.preview_only
    and s.expires_at>now() and s.claimed_at is null and i.signup_phone_hash is not null and i.expires_at>now())
$$;
revoke all on function public.kcp_signup_invited(text) from public,anon,authenticated;
grant execute on function public.kcp_signup_invited(text) to service_role;

create or replace function public.has_kcp_preview_session(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.kcp_preview_invites i join public.signup_sessions s on s.id=i.session_id
    where s.token_hash=encode(extensions.digest(p_token,'sha256'),'hex') and s.preview_only
    and s.expires_at>now() and s.claimed_at is null and (i.signup_phone_hash is null or i.expires_at>now()))
$$;

create or replace function public.signup_account_phone(p_token text) returns text
language plpgsql security definer set search_path=public,extensions,pg_temp as $$
declare v public.signup_sessions;
begin
  select * into v from public.signup_sessions
    where token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
      and expires_at>now() and claimed_at is null for update;
  if not found or v.kakao_owner is not null or v.verified_at is null or v.verified_phone is null
     or v.verified_di_hash is null then
    raise exception 'signup identity required' using errcode='42501';
  end if;
  if v.preview_only then
    if not public.kcp_signup_phone_matches(v.id,v.verified_phone) then
      raise exception 'signup identity required' using errcode='42501';
    end if;
  elsif not public.carrier_identity_required() then
    raise exception 'signup unavailable' using errcode='42501';
  end if;
  if v.policy_version is distinct from (select signup_version from public.policy_control where id) then
    raise exception 'policy_version_mismatch' using errcode='PT409';
  end if;
  if exists (select 1 from public.profiles where phone=v.verified_phone)
     or exists (select 1 from public.carrier_identity_links where di_hash=v.verified_di_hash)
     or exists (select 1 from auth.users where phone=ltrim(v.verified_phone,'+')
       and (raw_app_meta_data->>'after_phone_signup') is distinct from 'true') then
    raise exception 'identity already in use' using errcode='23505';
  end if;
  if v.account_attempts>=5 then raise exception 'daily limit'; end if;
  update public.signup_sessions set account_attempts=account_attempts+1 where id=v.id;
  return v.verified_phone;
end $$;
revoke all on function public.signup_account_phone(text) from public, anon, authenticated;
grant execute on function public.signup_account_phone(text) to service_role;

create or replace function public.create_signup_profile(
  p_token text,p_hub_id text,p_gender public.gender default null
) returns public.profiles
  language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare v public.signup_sessions; p public.profiles; v_gender public.gender;
begin
  if auth.uid() is null then raise exception 'unauthenticated' using errcode='28000'; end if;
  select * into v from public.signup_sessions
    where token_hash=encode(extensions.digest(p_token,'sha256'),'hex') for update;
  if not found then raise exception 'signup expired' using errcode='P0002'; end if;
  if v.claimed_by=auth.uid() then
    select * into p from public.profiles where id=auth.uid() and account_state='active';
    if found then return p; end if;
  end if;
  if v.preview_only then
    if v.verified_at is null or not public.kcp_signup_phone_matches(v.id,v.verified_phone) then
      raise exception 'signup unavailable' using errcode='42501';
    end if;
  elsif v.verified_at is not null and not public.carrier_identity_required() then
    raise exception 'signup unavailable' using errcode='42501';
  end if;
  if v.claimed_at is not null or v.expires_at<=now() then
    raise exception 'signup expired' using errcode='P0002';
  end if;
  if v.policy_version is distinct from (select signup_version from public.policy_control where id) then
    raise exception 'policy_version_mismatch' using errcode='PT409';
  end if;
  if exists(select 1 from public.profiles where id=auth.uid()) then
    raise exception 'account already registered' using errcode='23505';
  end if;
  if public.carrier_identity_required() and v.verified_at is null then
    raise exception 'signup identity required' using errcode='42501';
  end if;
  v_gender := case when v.verified_at is not null then v.verified_gender else p_gender end;
  if v_gender is null then raise exception 'gender required' using errcode='22023'; end if;
  if v.verified_at is null then
    p := public.create_my_profile_base(v_gender,p_hub_id);
  else
    perform 1 from auth.users where id=auth.uid() for update;
    -- The service-issued phone account must have the exact number on the proof.
    -- A Kakao identity is recorded by Auth, independent of email consent at Kakao.
    if not exists (
      select 1 from auth.identities where user_id=auth.uid() and provider='kakao'
        and v.kakao_owner=auth.uid()
    ) and not exists (
      select 1 from auth.users where v.kakao_owner is null and id=auth.uid() and phone_confirmed_at is not null
        and phone=ltrim(v.verified_phone,'+')
        and raw_app_meta_data->>'after_phone_signup'='true'
    ) then
      raise exception 'verified login required' using errcode='42501';
    end if;
    if nullif(trim(p_hub_id),'') is null then
      raise exception 'hub required' using errcode='22023';
    end if;
    insert into public.profiles(id, gender, hub_id, company_email, email_verified_at)
      select id, v_gender, p_hub_id, nullif(lower(email),''), email_confirmed_at
        from auth.users where id=auth.uid()
      returning * into p;
  end if;
  if v.verified_at is not null then
    begin
      insert into public.carrier_identity_links(user_id,di_hash) values(p.id,v.verified_di_hash);
      update public.profiles set birth=v.verified_birth,phone=v.verified_phone,
        phone_verified_at=v.verified_at,identity_verified_at=v.verified_at,
        identity_verification_id=v.verification_id where id=p.id;
    exception when unique_violation then
      raise exception 'identity already in use' using errcode='23505';
    end;
  end if;
  insert into public.policy_consents(user_id,policy_version,evidence_source,accepted_at)
    values(p.id,v.policy_version,'explicit',v.accepted_at);
  update public.profiles set terms_agreed_at=v.accepted_at,privacy_agreed_at=v.accepted_at,
    agreed_policy_version=v.policy_version where id=p.id returning * into p;
  update public.signup_sessions set claimed_by=p.id,claimed_at=now(),verified_gender=null,
    verified_birth=null,verified_phone=null,verified_di_hash=null,ip_hash=''
    where id=v.id;
  insert into public.events(user_id,name,props) values(p.id,'consent_recorded',
    jsonb_build_object('policy_version',v.policy_version,'accepted_at',v.accepted_at));
  return p;
end $$;
