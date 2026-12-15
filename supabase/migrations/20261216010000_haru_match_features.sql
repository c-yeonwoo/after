-- Regenerate only when public facts change. No free text, birth, payment,
-- private interview, assistant memory or unapproved preference is copied.
create schema after_matching;
revoke all on schema after_matching from public, anon, authenticated, service_role;
create table after_matching.profile_features (
  member_id uuid primary key references public.profiles on delete cascade,
  signals text[] not null,
  computed_at timestamptz not null default clock_timestamp()
);
alter table after_matching.profile_features enable row level security;

create function after_matching.analyze(items jsonb) returns text[]
language sql immutable set search_path=pg_catalog,pg_temp as $$
  select array(
    select k || ':' || choice
    from unnest(array['relationship_goal','first_date','closeness','care','rhythm','topics']) k
    cross join lateral jsonb_array_elements_text(items->k) choice
    order by k,choice
  )
$$;
create function after_matching.update_features() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if new.role='member' and new.account_state='active' and new.onboarding_step=7 then
    insert into after_matching.profile_features as f(member_id, signals)
    values(new.id,after_matching.analyze(new.profile_public_signals))
    on conflict(member_id) do update set signals=excluded.signals,computed_at=clock_timestamp()
      where f.signals is distinct from excluded.signals;
  else
    delete from after_matching.profile_features where member_id=new.id;
  end if;
  return new;
end $$;
create trigger after_update_features after insert or update of
  profile_public_signals,onboarding_step,role,account_state on public.profiles
  for each row execute function after_matching.update_features();
insert into after_matching.profile_features(member_id,signals)
  select id,after_matching.analyze(profile_public_signals) from public.profiles
  where role='member' and account_state='active' and onboarding_step=7;

-- The two participants need not give the same weight to the same signal.
-- A match on multiple values within one axis counts once. No penalty for missing data.
create function after_matching.compare(viewer uuid, peer uuid)
returns table(points integer,dimensions integer,legacy_count integer,days integer,
              common_values text[],goal_conflict boolean)
language sql stable set search_path=pg_catalog,public,pg_temp as $$
  select coalesce(a.weight,0) + least(cardinality(l.common),2)
           + case when me.hub_id=p.hub_id then 1 else 0 end
           + case when w.n>0 then 1 else 0 end,
         a.n,cardinality(l.common),w.n,coalesce(a.words,'{}'::text[])||l.common,
         case when me.profile_public_signals ? 'relationship_goal' and p.profile_public_signals ? 'relationship_goal'
           then not ((me.profile_public_signals->'relationship_goal') ? (p.profile_public_signals#>>'{relationship_goal,0}'))
           else false end
  from public.profiles me join public.profiles p on p.id=peer
  left join after_matching.profile_features f on f.member_id=me.id
  left join after_matching.profile_features g on g.member_id=p.id
  left join public.meet_windows mw on mw.user_id=me.id and mw.updated_at>now()-interval '14 days'
  left join public.meet_windows pw on pw.user_id=p.id and pw.updated_at>now()-interval '14 days'
  cross join lateral (
    select count(distinct axis)::int n,
      (count(distinct axis)*2 + count(distinct axis) filter(where axis in ('first_date','relationship_goal')))::int weight,
      array_agg(word order by case axis when 'first_date' then 0 when 'relationship_goal' then 1 else 2 end,word) words
    from (
      select split_part(s,':',1) axis,split_part(s,':',2) word from unnest(f.signals) s
      where s=any(g.signals) and not exists(
        select 1 from public.intro_signal_discounts d where d.member_id=me.id and d.signal=split_part(s,':',2))
    ) x
  ) a
  cross join lateral (
    select array(select distinct t from unnest(me.interests) t
       where me.profile_story is null and p.profile_story is null and t=any(p.interests)
         and btrim(t)<>'' and not exists(select 1 from public.intro_signal_discounts d
           where d.member_id=me.id and d.signal=t)
       order by t) common
  ) l
  cross join lateral (
    select case when mw.user_id is null or pw.user_id is null then null
      else (select count(distinct x)::integer from unnest(mw.weekdays) x where x=any(pw.weekdays)) end n
  ) w
  where me.id=viewer
$$;

-- Topic corrections work for every public dimension. Old profile tags stay opt-in.
create or replace function public.public_intro_topics(p profiles) returns text[]
language sql immutable set search_path=public,pg_temp as $$
  select array(select distinct v from (
    select split_part(s,':',2) v from unnest(after_matching.analyze(p.profile_public_signals)) s
    union all select unnest(p.interests) where p.profile_story is null
    union all select unnest(p.topics) where p.profile_story is null
  ) a where btrim(v)<>'' order by v)
$$;
-- Build copy at read time, never persist a pair score or a private factor on a public profile.
create or replace function public.intro_reading_note(p_candidate uuid,p_curated text)
returns table(shared text[],reason text) language sql stable set search_path=public,pg_temp as $$
  select facts.items, coalesce(public.feedback_intro_reason(peer.id),nullif(btrim(p_curated),''),
    case when cardinality(facts.items)>0 then format('두 분의 프로필에서 ‘%s’라는 공통점을 찾았어요.',facts.items[1])
         when peer.profile_public_signals->'first_date' ? '함께 걷기' then '처음 만날 때 나란히 걷는 자리가 편하다고 한 분이에요.'
         when peer.profile_public_signals->'first_date' ? '짧게 커피' then '처음엔 커피 한 잔으로 가볍게 알아가고 싶다는 분이에요.'
         else '이번에 소개할 분이에요. 프로필에서 직접 알아보세요.' end)
  from public.profiles me join public.profiles peer on peer.id=p_candidate
  cross join lateral after_matching.compare(me.id,peer.id) cmp
  cross join lateral (
    select cmp.common_values || array(select distinct t from unnest(me.topics) t
       where me.profile_story is null and peer.profile_story is null and t=any(peer.topics)
         and btrim(t)<>'' and not t=any(cmp.common_values) and not exists (
           select 1 from intro_signal_discounts d where d.member_id=me.id and d.signal=t)
       order by t) items
  ) facts where me.id=auth.uid()
$$;
revoke all on all functions in schema after_matching from public,anon,authenticated,service_role;
revoke all on all tables in schema after_matching from public,anon,authenticated,service_role;


CREATE OR REPLACE FUNCTION public.next_candidate()
 RETURNS SETOF public_profiles
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_candidate uuid;
  pref text; remaining text[];
begin
  if v_uid is null or public.member_meeting_hold(v_uid) or public.my_gender() <> 'female'
     or not (public.member_readiness(v_uid)->>'ready')::boolean then
    return;
  end if;

  -- Concurrent home/detail requests from one viewer must keep the first impression.
  perform pg_advisory_xact_lock(hashtextextended('next-candidate:' || v_uid::text, 0));
  select ci.candidate_id into v_candidate
    from public.candidate_impressions ci
   where ci.viewer_id = v_uid
     and public.is_eligible_candidate(ci.candidate_id)
     and not exists (select 1 from public.affinities a
                      where a.from_id = v_uid and a.to_id = ci.candidate_id)
     and not public.is_excluded(v_uid, ci.candidate_id)
   order by ci.last_shown_at desc limit 1;

  if v_candidate is null then
    pref := public.latest_date_preference(v_uid);
    remaining := remaining_intro_signals(v_uid);
    select p.id into v_candidate
      from public.profiles p
      left join lateral (
        select count(*)::integer as viewer_count, max(ci.last_shown_at) as last_shown_at
          from public.candidate_impressions ci where ci.candidate_id = p.id
      ) exposure on true
     where public.is_eligible_candidate(p.id)
       and not exists (select 1 from public.affinities a
                        where a.from_id = v_uid and a.to_id = p.id)
       and not public.is_excluded(v_uid, p.id)
     order by public.published_date_matches(pref,p.profile_public_signals,p.profile_story is null,p.interests) desc,
              (case when cardinality(remaining)>0 then public_intro_topics(p) && remaining else false end) desc,
              (select points from after_matching.compare(v_uid,p.id)) desc nulls last,
              exposure.viewer_count asc, exposure.last_shown_at asc nulls first,
              p.created_at asc, p.id asc
     for update of p skip locked limit 1;
    if v_candidate is not null then
      insert into public.candidate_impressions (viewer_id, candidate_id)
      values (v_uid, v_candidate)
      on conflict (viewer_id, candidate_id) do update
        set last_shown_at = now(),
            show_count = candidate_impressions.show_count + 1;
    end if;
  end if;
  return query select pp.* from public.public_profiles pp where pp.id = v_candidate;
end $function$
;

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
    and not public.is_excluded(m.id,f.id)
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
