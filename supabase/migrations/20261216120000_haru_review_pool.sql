-- No mode change. Keep the production decision path and the comparison separate.
-- Freeze the original seed cohort once. The seeder wrote a single timestamp
-- to all four fields, including the operator-only photo review and verification.
-- A member's editable purpose alone never confers review status.
create table after_matching.legacy_review_members (
  member_id uuid primary key references auth.users(id) on delete cascade
);
alter table after_matching.legacy_review_members enable row level security;
revoke all on after_matching.legacy_review_members from public,anon,authenticated,service_role;
insert into after_matching.legacy_review_members(member_id)
  select u.id from auth.users u join public.profiles p on p.id=u.id
  where u.raw_user_meta_data->>'purpose'='app_store_review'
    and p.email_verified_at=p.photo_reviewed_at and p.photo_reviewed_at=p.terms_agreed_at
    and p.photo_reviewed_at=p.privacy_agreed_at and p.photo_state='approved'
    and u.email_confirmed_at is not null and p.role='member';

-- New seeds are identified by a server-managed claim. Addresses never
-- participate in matching or get copied into the deployable migration.
create function after_matching.review_accounts() returns setof uuid
language sql stable set search_path=pg_catalog,pg_temp as $$
  select member_id from after_matching.legacy_review_members
  union
  select id from auth.users where raw_app_meta_data @> '{"after_review_account":true}'::jsonb
$$;

-- The primary area is only a preference. Both members must explicitly accept
-- at least one common location, including any extra areas they selected.
create or replace function public.meeting_areas_overlap(p_first uuid,p_second uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  with reviewers as materialized (select after_matching.review_accounts() as id)
  select coalesce((public.member_area_ids(p_first) && public.member_area_ids(p_second))
    and (p_first in (select id from reviewers))=(p_second in (select id from reviewers)),false)
$$;

-- Home can only ADD explicitly selected, previously absent public fields. Never
-- derive them from private drafts. Reject stale changes and cross-account tabs.
create function public.add_my_intro_preferences(p_owner uuid,p_expected jsonb,p_additions jsonb)
returns public.profiles language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare me public.profiles;
begin
  if auth.uid() is null or p_owner is distinct from auth.uid() then
    raise exception 'owner required' using errcode='42501';
  end if;
  select * into me from public.profiles where id=auth.uid() and role='member'
    and account_state='active' and onboarding_step=7 for update;
  if not found or not public.member_policy_current(me.id) then
    raise exception 'current member required' using errcode='42501';
  end if;
  if me.profile_public_signals is distinct from p_expected then
    raise exception 'public choices changed' using errcode='PT409';
  end if;
  if p_additions is null or p_additions='{}'::jsonb or
     p_additions is distinct from public.normalize_profile_signals(p_additions) or
     p_additions - array['relationship_goal','first_date'] <> '{}'::jsonb or
     exists(select 1 from jsonb_object_keys(p_additions) k where me.profile_public_signals ? k) then
    raise exception 'choose new public options' using errcode='22023';
  end if;
  update public.profiles set profile_public_signals=profile_public_signals||p_additions
    where id=me.id returning * into me;
  return me;
end $$;
revoke all on function public.add_my_intro_preferences(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.add_my_intro_preferences(uuid,jsonb,jsonb) to authenticated;

-- Keep the existing admin role + MFA checks, preserve the ordering of the list.
alter function public.admin_curation_targets() set schema after_matching;
revoke all on function after_matching.admin_curation_targets() from public,anon,authenticated,service_role;
create function public.admin_curation_targets()
returns table(id uuid,name text,hub_id text,photo_url text,receiving boolean,pool_count bigint,
  blocked_count bigint,queued_count bigint,delivered_count bigint,oldest_like_hours integer,has_open_intro boolean)
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
  select * from after_matching.admin_curation_targets() t
    where t.id not in (select after_matching.review_accounts())
$$;
revoke all on function public.admin_curation_targets() from public,anon;
grant execute on function public.admin_curation_targets() to authenticated;

CREATE OR REPLACE FUNCTION public.curation_recommendation_tick(p_male uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare n integer;
begin
  -- The global and per-member refreshes share a lock: never overwrite each
  -- other's newer snapshot. A read can keep the last snapshot if another runs.
  if not pg_try_advisory_xact_lock(hashtextextended('curation_recommendation_tick',0)) then return 0; end if;
  delete from public.curation_recommendations where p_male is null or male_id=p_male;
  insert into public.curation_recommendations(male_id,female_id,score,
    preference_dimensions,shared_interests,schedule_overlap,liked_at)
  select m.id,f.id,
    cmp.points,cmp.dimensions,cmp.legacy_count,cmp.days,a.created_at
  from public.affinities a
  join public.eligible_profiles em on em.id=a.to_id and em.gender='male'
  join public.eligible_profiles ef on ef.id=a.from_id and ef.gender='female' and public.meeting_areas_overlap(em.id,ef.id)
  join public.profiles m on m.id=em.id join public.profiles f on f.id=ef.id
  cross join lateral after_matching.compare(m.id,f.id) cmp
  where a.verdict='like' and (p_male is null or m.id=p_male)
    and m.id not in (select after_matching.review_accounts())
    and not public.is_excluded(m.id,f.id)
    and not exists(select 1 from after_matching.issued d where d.male_id=m.id and d.female_id=f.id)
    and not exists(select 1 from public.events e where e.user_id=m.id and e.name='intro_queue_expired'
      and e.props->>'female_id'=f.id::text)
    and not exists(select 1 from public.intros i where i.male_id=m.id and i.female_id=f.id)
    and not exists(select 1 from public.intro_queue q where q.male_id=m.id and q.female_id=f.id);
  get diagnostics n=row_count;
  if p_male is null then
    insert into public.curation_batch_state values(true,now(),n)
      on conflict(singleton) do update set last_success_at=excluded.last_success_at,pair_count=excluded.pair_count;
  end if;
  -- Text is a short-lived drafting aid, not a second permanent profile store.
  delete from public.pair_brief_drafts where created_at<now()-interval '24 hours';
  return n;
end $function$
;

create function after_matching.axis_count(person uuid) returns integer
language sql stable set search_path=pg_catalog,pg_temp as $$
  select count(distinct split_part(s,':',1))::integer from after_matching.profile_features x
  cross join lateral unnest(x.signals) s where x.member_id=person
$$;

-- An operator may review limited evidence. No raw text, AI inference, private
-- memory, or implicit consent. Never treat conflicting answers as missing data.
create function after_matching.review_basis(m uuid,f uuid) returns text
language sql stable set search_path=pg_catalog,pg_temp as $$
  select case when c.dimensions=1 then 'one_axis'
    when exists (
      select 1 from public.profiles a join public.profiles b on b.id=f
      cross join lateral unnest(a.interests) t
      where a.id=m and a.profile_story is null and b.profile_story is null
        and btrim(t)<>'' and t=any(b.interests)
        and not exists(select 1 from public.intro_signal_discounts d
          where d.member_id in (m,f) and d.signal=t)
    ) then 'interest' end
  from after_matching.compare(m,f) c
  where c.dimensions<2 and (after_matching.axis_count(m)<2 or after_matching.axis_count(f)<2)
    and not coalesce(c.goal_conflict,false) and c.days is distinct from 0
$$;

-- Keep just the incremental pairs. The baseline + extras still has a single
-- 50-pair budget, and a person may appear once across the whole simulation.
create table after_matching.shadow_extras (
  male_id uuid primary key references public.profiles on delete cascade,
  female_id uuid unique not null references public.profiles on delete cascade,
  kind text not null check(kind in ('next','one_axis','interest'))
);
alter table after_matching.shadow_extras enable row level security;
revoke all on after_matching.shadow_extras from public,anon,authenticated,service_role;
create function after_matching.forget_extra() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if new.account_state<>'active' or new.paused_at is not null then
    delete from after_matching.shadow_extras where new.id in(male_id,female_id);
  end if;
  return new;
end $$;
create trigger forget_extra_on_exit after update of account_state,paused_at on public.profiles
for each row execute function after_matching.forget_extra();

alter table after_matching.policy add column comparison jsonb;

-- Reuse the original transaction lock and live implementation. Never promote
-- an experimental pair to a card. Reserve strict picks first, then qualified
-- alternatives, then manual-only suggestions based on sparse public answers.
alter function after_matching.run_batch() rename to run_strict_batch;
create function after_matching.run_batch() returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  sent integer; remaining integer; target record; candidate record; manual boolean;
  reason text; basis text; blocked jsonb:='{}'; assessed integer:=0;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('curation_recommendation_tick',0)) then return 0; end if;
  sent:=after_matching.run_strict_batch();
  delete from after_matching.shadow_extras;
  update after_matching.policy set comparison=null where singleton;
  select 50-ready into remaining from after_matching.policy where singleton and mode='shadow';
  if not found then return sent; end if;

  foreach manual in array array[false,true] loop
    for target in
      select r.male_id from public.curation_recommendations r
       where not exists(select 1 from after_matching.shadow_picks p where p.male_id=r.male_id)
         and not exists(select 1 from after_matching.shadow_extras x where x.male_id=r.male_id)
       group by r.male_id order by min(r.liked_at),r.male_id
    loop
      exit when remaining<=0;
      for candidate in select female_id,ordinality from after_matching.ranked(target.male_id) with ordinality
      loop
        if exists(select 1 from after_matching.shadow_picks p where p.female_id=candidate.female_id)
           or exists(select 1 from after_matching.shadow_extras x where x.female_id=candidate.female_id)
        then reason:='reserved';
        else reason:=after_matching.decision(target.male_id,candidate.female_id); end if;
        if not manual and candidate.ordinality=1 then
          assessed:=assessed+1;
          blocked:=jsonb_set(blocked,array[reason],to_jsonb(coalesce((blocked->>reason)::integer,0)+1));
        end if;
        basis:=case
          when not manual and reason='ready' and candidate.ordinality>1 then 'next'
          when manual and reason='evidence' then after_matching.review_basis(target.male_id,candidate.female_id)
        end;
        if basis is null then continue; end if;
        insert into after_matching.shadow_extras values(target.male_id,candidate.female_id,basis);
        remaining:=remaining-1;
        exit;
      end loop;
    end loop;
  end loop;
  update after_matching.policy set comparison=jsonb_build_object(
    'next', (select count(*) from after_matching.shadow_extras where kind='next'),
    'manual', (select count(*) from after_matching.shadow_extras where kind<>'next'),
    'held',assessed,'reasons',blocked)
  where singleton;
  return sent;
end $$;


-- Live population and like funnel are read-only. The comparison stays tied
-- to the last scheduled batch, independently of manual screen refreshes.
create function after_matching.funnel() returns jsonb
language sql stable set search_path=pg_catalog,pg_temp as $$
  with members as materialized (
    select p.id,p.gender,p.onboarding_step=7 as complete,
      p.phone_verified_at is not null as phone_ok,
      coalesce(cardinality(p.photo_paths),0)>=3 and p.photo_state='approved' as photos_ok,
      p.photo_state='pending' and coalesce(cardinality(p.photo_paths),0)>=3 as awaiting_review,
      e.id is not null and p.hub_id<>'undecided' as eligible,
      after_matching.axis_count(p.id)>=2 as enough
    from public.profiles p left join public.eligible_profiles e on e.id=p.id
    where p.role='member' and p.account_state='active'
      and p.id not in (select after_matching.review_accounts())
  ), by_gender as (
    select g.gender, count(m.id) total, count(*) filter(where complete) completed,
      count(*) filter(where phone_ok) phone, count(*) filter(where photos_ok) photos,
      count(*) filter(where awaiting_review) pending, count(*) filter(where eligible) eligible,
      count(*) filter(where eligible and enough) sufficient
    from unnest(array['female','male']::public.gender[]) g(gender)
    left join members m on m.gender=g.gender group by g.gender
  ), likes as (
    select case
      when not (f.eligible and m.eligible) then 'eligibility'
      when not public.meeting_areas_overlap(m.id,f.id) then 'area'
      when public.is_excluded(m.id,f.id) then 'exclusion'
      when exists(select 1 from public.intro_queue q where q.male_id=m.id and q.female_id=f.id)
        or exists(select 1 from public.intros i where i.male_id=m.id and i.female_id=f.id)
        or exists(select 1 from after_matching.issued d where d.male_id=m.id and d.female_id=f.id)
        or exists(select 1 from public.events e where e.name='intro_queue_expired' and e.user_id=m.id
          and e.props->>'female_id'=f.id::text) then 'known'
      else 'pool' end stage
    from public.affinities a
    join members f on f.id=a.from_id and f.gender='female'
    join members m on m.id=a.to_id and m.gender='male'
    where a.verdict='like'
  )
  select jsonb_build_object(
    'population',(select jsonb_object_agg(g.gender,to_jsonb(g)-'gender') from by_gender g),
    'seen',(select count(*) from public.candidate_impressions c
      join members f on f.id=c.viewer_id and f.gender='female'
      join members m on m.id=c.candidate_id and m.gender='male'),
    'likes',count(*),'eligibility',count(*) filter(where stage='eligibility'),
    'area',count(*) filter(where stage='area'),'exclusion',count(*) filter(where stage='exclusion'),
    'known',count(*) filter(where stage='known'),'pool',count(*) filter(where stage='pool'),
    'carrier_required',public.carrier_identity_required())
  from likes
$$;
create or replace function public.admin_haru_batch_status() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return (select (to_jsonb(s)-'singleton') || jsonb_build_object('funnel',after_matching.funnel())
           from after_matching.policy s where singleton);
end $$;

create or replace function public.admin_curation_recommendations(p_male uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare items jsonb; candidate uuid; mode_info jsonb;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  perform public.curation_recommendation_tick(p_male);
  select coalesce(jsonb_agg((to_jsonb(r)-'ordinality') || jsonb_build_object(
      'shadow_extra', case
        when x.kind='next' and after_matching.decision(r.male_id,r.female_id)='ready' then x.kind
        when x.kind in ('interest','one_axis') and after_matching.decision(r.male_id,r.female_id)='evidence'
          and x.kind=after_matching.review_basis(r.male_id,r.female_id) then x.kind end,
      'shadow_pick', case when sp.male_id is not null
        then after_matching.decision(r.male_id,r.female_id)='ready' else false end)
      order by r.ordinality),'[]'::jsonb)
    into items from after_matching.ranked(p_male) with ordinality r
    left join after_matching.shadow_extras x on x.male_id=r.male_id and x.female_id=r.female_id
      and exists(select 1 from after_matching.policy where singleton and mode='shadow'
        and last_run>=now()-interval '20 minutes')
    left join after_matching.shadow_picks sp on sp.male_id=r.male_id and sp.female_id=r.female_id
      and exists(select 1 from after_matching.policy where singleton and mode='shadow'
        and last_run>=now()-interval '20 minutes');
  candidate:=(items#>>'{0,female_id}')::uuid;
  select (to_jsonb(s)-'singleton') || jsonb_build_object(
    'decision',after_matching.decision(p_male,candidate),
    'has_automatic_card',exists(select 1 from intro_queue q where q.male_id=p_male and q.opened_at is null and q.curated_by is null))
    into mode_info from after_matching.policy s where singleton;
  return jsonb_build_object('batch',(select to_jsonb(s)-'singleton' from public.curation_batch_state s),
    'as_of',now(),'items',items,'automatic',mode_info);
end $$;

revoke all on all functions in schema after_matching from public,anon,authenticated,service_role;
