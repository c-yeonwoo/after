-- Registration/recovery must be reachable without disclosing any member data.
-- Do not enable the separate company-wide enforcement switch here.
create function public.admin_setup_state() returns boolean
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not exists(select 1 from profiles where id=auth.uid() and role='admin' and account_state='active') then
    raise exception 'active operator required' using errcode='42501';
  end if;
  return (select admin_mfa_required from app_settings where id);
end $$;
revoke all on function public.admin_setup_state() from public,anon;
grant execute on function public.admin_setup_state() to authenticated;

-- Central gate shared by the existing RPCs and access policies.
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
  select exists(select 1 from profiles where id=auth.uid() and role='admin' and account_state='active')
    and coalesce(auth.jwt()->>'aal'='aal2',false)
$$;

-- The previous response exposed email and a photo path even for a name-only search.
drop function public.admin_members(gender,account_state,text,text,boolean);
create function public.admin_members(
  p_gender gender default null, p_state account_state default null, p_hub text default null,
  p_query text default null, p_paused boolean default null,
  p_before timestamptz default null, p_before_id uuid default null
) returns table (
  id uuid, name text, gender gender, hub_id text, email_hint text, account_state account_state,
  role text, onboarding_step smallint, paused_at timestamptz, created_at timestamptz,
  unused_tickets bigint, has_active_meeting boolean, pending_reports_against bigint, total_count bigint
) language plpgsql stable security definer set search_path=public,pg_temp as $$
declare term text:=nullif(btrim(p_query),'');
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if (p_before is null) <> (p_before_id is null) or length(term)>254 then
    raise exception 'invalid member filter' using errcode='22023';
  end if;
  return query
  with filtered as (
    select p.id,p.created_at,count(*) over() as total_count from profiles p
    where (p_gender is null or p.gender=p_gender) and (p_state is null or p.account_state=p_state)
      and (p_hub is null or p.hub_id=p_hub)
      and (p_paused is null or (p.paused_at is not null)=p_paused)
      and (term is null or strpos(lower(p.name),lower(term))>0 or lower(p.company_email)=lower(term))
  ), page as (
    select f.* from filtered f where p_before is null or (f.created_at,f.id)<(p_before,p_before_id)
    order by f.created_at desc,f.id desc limit 30
  )
  select p.id,p.name,p.gender,p.hub_id,
    case when position('@' in p.company_email)>1 then left(p.company_email,1)||'•••@•••' end,
    p.account_state,p.role,p.onboarding_step,p.paused_at,p.created_at,
    (select count(*) from tickets t where t.user_id=p.id and t.state='unused' and t.expires_at>now()),
    exists(select 1 from meetings m join intros i on i.id=m.intro_id
      where m.cancelled_at is null and m.completed_at is null and (i.male_id=p.id or i.female_id=p.id)),
    (select count(*) from content_reports r where r.accused_id=p.id and r.state='pending'),
    page.total_count
  from page join profiles p on p.id=page.id order by p.created_at desc,p.id desc;
end $$;
revoke all on function public.admin_members(gender,account_state,text,text,boolean,timestamptz,uuid) from public,anon;
grant execute on function public.admin_members(gender,account_state,text,text,boolean,timestamptz,uuid) to authenticated;

alter function public.admin_member_detail(uuid) rename to admin_member_detail_private;
revoke all on function public.admin_member_detail_private(uuid) from public,anon,authenticated;
create function public.admin_member_detail(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return public.admin_member_detail_private(p_user) #- '{profile,company_email}';
end $$;
revoke all on function public.admin_member_detail(uuid) from public,anon;
grant execute on function public.admin_member_detail(uuid) to authenticated;

-- A fixed purpose prevents email or other personal notes from entering the audit trail.
create function public.admin_reveal_email(p_user uuid,p_purpose text) returns text
language plpgsql security definer set search_path=public,pg_temp as $$
declare address text;
begin
  if not public.is_admin() or (auth.jwt()->>'aal') is distinct from 'aal2' then
    raise exception 'verified operator required' using errcode='42501';
  end if;
  if p_purpose is null or p_purpose not in ('support','safety') then
    raise exception 'purpose required' using errcode='22023';
  end if;
  select company_email into address from profiles where id=p_user and account_state<>'withdrawn';
  if address is null then return null; end if;
  insert into admin_actions(actor_id,target_user,kind,note)
  values(auth.uid(),p_user,'admin_security',case p_purpose when 'support' then '가입 이메일 확인 · 고객 문의' else '가입 이메일 확인 · 안전 신고' end);
  return address;
end $$;
revoke all on function public.admin_reveal_email(uuid,text) from public,anon;
grant execute on function public.admin_reveal_email(uuid,text) to authenticated;
