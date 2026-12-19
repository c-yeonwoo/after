-- A separate, optional interview. No free text, photo inferences, provider payloads,
-- staff-visible preference columns, or permanent exclusions.
create table after_matching.intake (
  owner_id uuid primary key references public.profiles(id) on delete cascade,
  traits jsonb not null default '{}',
  wants jsonb not null default '{}',
  must text[] not null default '{}',
  revision bigint not null default 1,
  confirmed_at timestamptz,
  check (jsonb_typeof(traits)='object' and jsonb_typeof(wants)='object')
);
alter table after_matching.intake enable row level security;
revoke all on after_matching.intake from public,anon,authenticated,service_role;

create function after_matching.erase_intake() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  if new.account_state='withdrawn' then
    delete from after_matching.intake where owner_id=new.id;
  end if;
  return new;
end $$;
create trigger erase_intake_on_exit after update of account_state on public.profiles
  for each row execute function after_matching.erase_intake();

-- Signals not in a public profile are volunteered specifically for matching.
-- Unknown is neutral for soft preferences. Required means confirmed matches only.
create function after_matching.preference_fit(viewer uuid, peer uuid) returns integer
language plpgsql stable set search_path=pg_catalog,pg_temp as $$
declare
  pref after_matching.intake;
  facts jsonb;
  key text; wanted text; actual text; total integer:=0;
begin
  select * into pref from after_matching.intake where owner_id=viewer;
  if not found or pref.wants='{}' then return 0; end if;
  select coalesce(t.traits,'{}') || jsonb_build_object(
    'age',case when p.birth is null or me.birth is null then null
               when extract(year from p.birth)>extract(year from me.birth) then 'younger'
               when extract(year from p.birth)<extract(year from me.birth) then 'older'
               else 'same' end,
    'smoking',p.smoking, 'drinking',p.drinking)
  into facts from public.profiles p join public.profiles me on me.id=viewer
  left join after_matching.intake t on t.owner_id=p.id where p.id=peer;
  for key,wanted in select * from jsonb_each_text(pref.wants) loop
    actual:=facts->>key;
    if actual=wanted
       or (key='drinking' and wanted='light' and actual in ('none','rare'))
       or (key='drinking' and wanted='together' and actual in ('rare','social')) then
      total:=total+1;
    elsif key=any(pref.must) then
      return -1;
    end if;
  end loop;
  return total;
end $$;

create function after_matching.blocked(a uuid,b uuid) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select exists(select 1 from after_matching.intake t where t.owner_id in(a,b)
    and cardinality(t.must)>0
    and after_matching.preference_fit(t.owner_id,case when t.owner_id=a then b else a end)<0)
$$;
create function after_matching.skip_pair(a uuid,b uuid) returns boolean
language sql stable set search_path=pg_catalog,pg_temp as $$
  select public.is_excluded(a,b) or after_matching.blocked(a,b)
$$;

-- Never return this contribution as a public score or include it in the
-- admin recommendation snapshot. Bound its influence on public compatibility.
create function after_matching.preference_bonus(viewer uuid,peer uuid) returns integer
language sql stable set search_path=pg_catalog,pg_temp as $$
  select least(4,greatest(0,after_matching.preference_fit(viewer,peer)))
  -- Only the reader’s soft choices affect order. The peer’s hard limits are already checked.
$$;

create function public.my_intro_criteria(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare u uuid:=auth.uid(); mine after_matching.intake;
begin
  if u is null or u is distinct from p_owner or not exists(select from public.profiles where id=u and role='member' and account_state='active')
    then raise exception 'member required' using errcode='42501'; end if;
  select * into mine from after_matching.intake where owner_id=u;
  return jsonb_build_object('revision',coalesce(mine.revision,0),'traits',coalesce(mine.traits,'{}'),
    'wants',coalesce(mine.wants,'{}'),'must',coalesce(mine.must,'{}'),
    'confirmedAt',mine.confirmed_at,'due',coalesce(mine.confirmed_at < now()-interval '90 days',false));
end $$;

create function after_matching.refresh_criteria(u uuid) returns void
language plpgsql set search_path=pg_catalog,pg_temp as $$
declare m uuid;
begin
  -- Only unconsumed cards can become ineligible. Open intros and dates are untouched.
  for m in delete from public.intro_queue q
      where u in(q.male_id,q.female_id) and q.opened_at is null
        and after_matching.blocked(q.male_id,q.female_id)
      returning q.male_id
  loop
    perform public.promote_intro_queue(m);
  end loop;
  delete from after_matching.shadow_picks where u in(male_id,female_id);
  delete from after_matching.shadow_extras where u in(male_id,female_id);
end $$;

-- Updating an existing profile must also release a now-ineligible queue slot.
create function after_matching.on_fact_change() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  perform after_matching.refresh_criteria(new.id);
  return new;
end $$;
create trigger refresh_criteria_on_profile_change
  after update of birth,smoking,drinking on public.profiles for each row
  when (row(old.birth,old.smoking,old.drinking) is distinct from row(new.birth,new.smoking,new.drinking))
  execute function after_matching.on_fact_change();
revoke all on function after_matching.refresh_criteria(uuid), after_matching.on_fact_change()
  from public,anon,authenticated,service_role;

create function public.save_intro_criteria(p_owner uuid,p_revision bigint,p_traits jsonb,p_wants jsonb,p_must text[],p_agree boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
  u uuid:=auth.uid();
  choices constant jsonb:='{"marriage":["soon","later","open","no"],"exercise":["enjoy","not_for_me"],
    "nightlife":["quiet","party"],"tattoo":["none","yes"],"care":["listen","space","small","checkin"],
    "style":["neat","casual","sporty","classic"]}';
  desired jsonb:=choices || '{"age":["older","same","younger"],"smoking":["none"],"drinking":["none","light","together"]}'::jsonb;
  empty boolean:=p_traits='{}' and p_wants='{}';
  saved bigint;
begin
  if u is null or u is distinct from p_owner then raise exception 'owner required' using errcode='42501'; end if;
  perform id from public.profiles where id=u and role='member' and account_state='active' for update;
  if not found then raise exception 'member required' using errcode='42501'; end if;
  if p_revision is distinct from coalesce((select revision from after_matching.intake where owner_id=u),0)
    then raise exception 'stale criteria' using errcode='PT409'; end if;
  if jsonb_typeof(p_traits) is distinct from 'object' or jsonb_typeof(p_wants) is distinct from 'object'
    or p_must is null or cardinality(p_must)>7 or coalesce(array_ndims(p_must),1)>1
    or octet_length(p_traits::text)+octet_length(p_wants::text)+octet_length(p_must::text)>1200
    or (not empty and p_agree is not true) then
    raise exception 'invalid criteria' using errcode='22023';
  end if;
  if exists(select from jsonb_each_text(p_traits) where (choices->key ? value) is not true)
    or exists(select from jsonb_each_text(p_wants) where (desired->key ? value) is not true)
    or exists(select from unnest(p_must) k where (p_wants ? k) is not true or k in ('style','care'))
    or cardinality(p_must)<>(select count(distinct k) from unnest(p_must) k)
    then raise exception 'unknown choice' using errcode='22023'; end if;
  -- Keep only the monotonic revision on reset so a stale tab cannot resurrect answers.
  insert into after_matching.intake as i(owner_id,traits,wants,must,confirmed_at)
  values (u,p_traits,p_wants,p_must,case when not empty then clock_timestamp() end)
  on conflict(owner_id) do update set traits=excluded.traits,wants=excluded.wants,
    must=excluded.must,revision=i.revision+1,confirmed_at=excluded.confirmed_at
  returning revision into saved;
  perform after_matching.refresh_criteria(u);
  return jsonb_build_object('revision',saved);
end $$;

revoke all on function public.my_intro_criteria(uuid),public.save_intro_criteria(uuid,bigint,jsonb,jsonb,text[],boolean) from public,anon;
grant execute on function public.my_intro_criteria(uuid),public.save_intro_criteria(uuid,bigint,jsonb,jsonb,text[],boolean) to authenticated;
revoke all on function after_matching.erase_intake(),after_matching.preference_fit(uuid,uuid),
  after_matching.blocked(uuid,uuid),after_matching.skip_pair(uuid,uuid),
  after_matching.preference_bonus(uuid,uuid) from public,anon,authenticated,service_role;

-- Preserve each function's grants, filtering and existing feedback/aging order.
-- Do not change is_excluded(): open conversations and second dates also use it.
do $patch$
declare signature text; original text; modified text;
begin
 foreach signature in array array[
   'public.next_candidate()', 'public.remaining_candidates()', 'public.admin_dashboard()',
   'public.notify_candidate_refill()', 'public.admin_like_pool(uuid)', 'public.next_openable_card(uuid)',
   'public.admin_set_queue(uuid,uuid[],text)', 'public.home_state_v2_before_beta_hold()',
   'public.curation_recommendation_tick(uuid)', 'public.first_intro_wait(public.profiles)',
   'public.beta_pool_snapshot(timestamptz)', 'after_matching.admin_curation_targets()',
   'after_matching.ranked(uuid)', 'after_matching.decision(uuid,uuid)', 'after_matching.funnel()'
 ] loop
   original:=pg_get_functiondef(signature::regprocedure);
   modified:=replace(replace(original,'public.is_excluded(','after_matching.skip_pair('),
                            'is_excluded(','after_matching.skip_pair(');
   if modified=original then raise exception 'missing candidate guard: %',signature; end if;
   if signature='public.next_candidate()' then
     original:=modified;
     modified:=replace(original,'(select points from after_matching.compare(v_uid,p.id)) desc',
       '((select points from after_matching.compare(v_uid,p.id)) + after_matching.preference_bonus(v_uid,p.id)) desc');
   elsif signature='after_matching.ranked(uuid)' then
     original:=modified;
     modified:=replace(original,'r.score desc,r.liked_at',
       '(r.score + after_matching.preference_bonus(r.male_id,r.female_id)) desc,r.liked_at');
   end if;
   if modified=original then raise exception 'missing order: %',signature; end if;
   execute modified;
 end loop;

 -- Pair writes already lock both profiles; recheck before a like, queue or charge can commit.
 original:=pg_get_functiondef('public.guard_pair_work_zone()'::regprocedure);
 modified:=replace(original,'  return new;', $body$
  if after_matching.blocked(v_first,v_second) then
    raise exception 'introduction unavailable' using errcode='23514';
  end if;
  return new;$body$);
 if original=modified then raise exception 'missing pair write fence'; end if;
 execute modified;
 original:=pg_get_functiondef('public.promote_intro_queue(uuid)'::regprocedure);
 modified:=replace(original,'and public.meeting_areas_overlap(q.male_id,q.female_id)',
   'and public.meeting_areas_overlap(q.male_id,q.female_id) and not after_matching.blocked(q.male_id,q.female_id)');
 if modified=original then raise exception 'missing queue gate'; end if;
 execute modified;
end $patch$;

-- A conversation suggestion comes exclusively from answers already published
-- by both parties. No private matching value, score or hidden profile in a teaser.
create function after_matching.talking_point(a jsonb,b jsonb) returns text
language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case
   when a ? 'relationship_goal' and b ? 'relationship_goal'
     and a->'relationship_goal' <> b->'relationship_goal'
     and not (a->'relationship_goal' ? '아직 알아가는 중' or b->'relationship_goal' ? '아직 알아가는 중')
     then '두 분이 기대하는 연애의 모습은 조금 달라요. “어떤 속도로 알아가면 편하세요?” 하고 가볍게 물어보세요.'
   when a ? 'first_date' and b ? 'first_date'
     and not (a->'first_date' ?| array(select jsonb_array_elements_text(b->'first_date')))
     then '처음에 편한 자리는 서로 다르게 골랐어요. “우리 처음엔 어디서 만나면 편할까요?” 하고 먼저 맞춰 보세요.'
   when a ? 'care' and b ? 'care'
     and not (a->'care' ?| array(select jsonb_array_elements_text(b->'care')))
     then '바쁜 날 반가운 배려는 조금 다를 수 있어요. “정신없는 날엔 어떤 연락이 제일 반가워요?” 하고 물어보세요.'
   end
$$;
revoke all on function after_matching.talking_point(jsonb,jsonb) from public,anon,authenticated,service_role;
do $patch$
declare original text; modified text;
begin
 original:=pg_get_functiondef('public.intro_reason_evidence_before_reaction(uuid,text)'::regprocedure);
 modified:=replace(original,$old$'peer_excerpt',excerpt$old$,$new$'peer_excerpt',excerpt,
    'talking_point',case when not headline_only then after_matching.talking_point(
      (select profile_public_signals from public.profiles where id=auth.uid()),peer.profile_public_signals) end$new$);
 if original=modified then raise exception 'missing evidence boundary'; end if;
 execute modified;
end $patch$;
