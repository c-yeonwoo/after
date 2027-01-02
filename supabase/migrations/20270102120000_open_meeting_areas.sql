-- 회원이 직접 고를 수 있는 만남 지역을 지금 연 권역으로 좁힌다(2027-01-02 결정 1).
-- 가입 화면만 막으면 환경설정이나 직접 호출로 다른 지역을 고를 수 있었다.
-- 운영자는 사유를 남기고 전국 목록에서 바꿀 수 있다(시험 계정 분리, 예외 처리).

-- src/lib/brand.ts 의 OPEN_HUB_IDS 와 같은 값이어야 한다(scripts/check-open-areas.ts).
create function public.open_meeting_areas() returns text[] language sql immutable
set search_path=public,pg_temp as $$ select array['gangnam','pangyo']::text[] $$;
revoke all on function public.open_meeting_areas() from public,anon;
grant execute on function public.open_meeting_areas() to authenticated,service_role;

-- 저장과 뒤처리는 한 곳에서 한다. 권한 검사는 부르는 쪽 책임이다.
create function public.apply_member_meeting_areas(p_member uuid,p_primary text,p_areas text[])
returns public.profiles language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.profiles; normalized text[];
begin
 if p_primary is null or p_areas is null or cardinality(p_areas) not between 1 and 17
    or array_position(p_areas,null) is not null or not p_areas <@ public.meeting_area_catalog()
    or not p_primary=any(p_areas) then
  raise exception 'choose meeting areas' using errcode='22023';
 end if;
 select array_agg(distinct area order by area) into normalized from unnest(p_areas) area;
 insert into public.member_meeting_areas(user_id,area_ids) values(p_member,normalized)
 on conflict(user_id) do update set area_ids=excluded.area_ids,updated_at=now();
 update public.profiles set hub_id=p_primary where id=p_member returning * into p;
 -- Hide unmatched queued introductions outside the newly chosen area. Opened
 -- introductions and confirmed appointments keep their rights and history.
 delete from public.intro_queue q where q.opened_at is null
   and (q.male_id=p_member or q.female_id=p_member)
   and not public.meeting_areas_overlap(q.male_id,q.female_id);
 delete from public.curation_recommendations r where r.male_id=p_member or r.female_id=p_member;
 return p;
end $$;
revoke all on function public.apply_member_meeting_areas(uuid,text,text[]) from public,anon,authenticated;

create or replace function public.set_my_meeting_areas(p_primary text,p_areas text[]) returns public.profiles
language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.profiles; allowed text[];
begin
 select * into p from public.profiles where id=auth.uid() and account_state='active' for update;
 if p.id is null then raise exception 'unauthenticated' using errcode='28000'; end if;
 -- 이미 저장해 둔 지역(기존 회원, 운영자가 옮긴 지역)은 그대로 둘 수 있고,
 -- 새로 고르는 지역은 연 권역이어야 한다.
 allowed:=public.open_meeting_areas()
   || coalesce(public.member_area_ids(p.id),'{}'::text[])
   || case when p.hub_id='undecided' then '{}'::text[] else array[p.hub_id] end;
 if p_areas is not null and array_position(p_areas,null) is null and not p_areas <@ allowed
    and p_areas <@ public.meeting_area_catalog() then
  raise exception 'area not open' using errcode='22023';
 end if;
 return public.apply_member_meeting_areas(p.id,p_primary,p_areas);
end $$;

create function public.admin_member_meeting_areas(p_member uuid) returns text[]
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
 if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
 return coalesce(public.member_area_ids(p_member),'{}'::text[]);
end $$;
revoke all on function public.admin_member_meeting_areas(uuid) from public,anon;
grant execute on function public.admin_member_meeting_areas(uuid) to authenticated;

alter table public.admin_actions drop constraint admin_actions_kind_check;
alter table public.admin_actions add constraint admin_actions_kind_check check (kind = any (array[
  'resolve_report','ban','unban','refund','cancel_meeting','review_photo','set_queue',
  'resolve_no_show','set_payments','fulfill_order','reset_photo','retry_notification',
  'set_queue_reason','upsert_place','reconcile_payment','case_transition','automation_rule',
  'automation_approval','policy_activation','admin_security','first_intro_check','beta_manual',
  'operator_sms','set_meeting_areas'
]));

create function public.admin_set_member_meeting_areas(p_member uuid,p_primary text,p_areas text[],p_note text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.profiles; before text[];
begin
 if not public.is_admin() or not public.admin_sensitive_auth_ok() then
  raise exception 'admin only' using errcode='42501'; end if;
 if p_note is null or length(btrim(p_note))=0 then
  raise exception 'reason required' using errcode='22023'; end if;
 select * into p from public.profiles where id=p_member and account_state='active' for update;
 if p.id is null then raise exception 'member not found' using errcode='P0002'; end if;
 before:=coalesce(public.member_area_ids(p_member),'{}'::text[]);
 perform public.apply_member_meeting_areas(p_member,p_primary,p_areas);
 insert into public.admin_actions(actor_id,kind,target_user,note)
  values(auth.uid(),'set_meeting_areas',p_member,
   array_to_string(before,',')||' → '||array_to_string(coalesce(public.member_area_ids(p_member),'{}'::text[]),',')
   ||' (대표 '||p_primary||') — '||btrim(p_note));
end $$;
revoke all on function public.admin_set_member_meeting_areas(uuid,text,text[],text) from public,anon;
grant execute on function public.admin_set_member_meeting_areas(uuid,text,text[],text) to authenticated;
