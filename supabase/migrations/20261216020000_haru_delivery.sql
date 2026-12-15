-- An owner-only switch. Installing this migration does not enable delivery.
-- Shadow mode records the same decision without publishing a card.
create table after_matching.policy (
  singleton boolean primary key default true check(singleton),
  mode text not null default 'off' check(mode in ('off','shadow','live')),
  last_run timestamptz, reviewed integer, ready integer, delivered integer
);
insert into after_matching.policy(singleton) values(true);
alter table after_matching.policy enable row level security;

-- Keep only the latest simulated pairs. They are not impressions, deliveries
-- or likes. Expose a flag on still-eligible ranked rows, never the raw table.
create table after_matching.shadow_picks (
  male_id uuid primary key references public.profiles on delete cascade,
  female_id uuid unique not null references public.profiles on delete cascade
);
alter table after_matching.shadow_picks enable row level security;

create function public.admin_haru_batch_status() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return (select jsonb_build_object('mode',mode,'last_run',last_run,
    'reviewed',reviewed,'ready',ready,'delivered',delivered)
    from after_matching.policy where singleton);
end $$;
revoke all on function public.admin_haru_batch_status() from public,anon,authenticated;
grant execute on function public.admin_haru_batch_status() to authenticated;

-- Never pretend an operator sent an automated card. No member RPC can insert here.
alter table public.intro_queue alter column curated_by drop not null;
comment on column public.intro_queue.curated_by is 'Operator who last saved the queue, NULL for an automatic introduction.';
create table after_matching.issued (
  male_id uuid not null references public.profiles on delete cascade,
  female_id uuid not null references public.profiles on delete cascade,
  automatic boolean not null,
  primary key(male_id,female_id)
);
create index issued_female on after_matching.issued(female_id);
alter table after_matching.issued enable row level security;
insert into after_matching.issued
  select male_id,female_id,false from public.intro_queue where delivered_at is not null
  union select reader_id,peer_id,false from public.beta_male_card_views;
create function after_matching.record_delivery() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  insert into after_matching.issued values(new.male_id,new.female_id,new.curated_by is null)
    on conflict do nothing;
  return new;
end $$;
create trigger remember_intro_delivery after insert or update of delivered_at on public.intro_queue
  for each row when(new.delivered_at is not null) execute function after_matching.record_delivery();

create function after_matching.erase_delivery() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  delete from after_matching.issued where male_id=new.id or female_id=new.id;
  delete from after_matching.shadow_picks where male_id=new.id or female_id=new.id;
  return new;
end $$;
create trigger forget_intro_delivery after update of account_state on public.profiles
  for each row when(new.account_state='withdrawn') execute function after_matching.erase_delivery();

-- A manual edit intentionally supersedes the background worker. Existing queue
-- entries are never replaced, re-timed or promoted by the background worker.
create or replace function public.admin_set_queue(p_male uuid,p_female_ids uuid[],p_note text) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if not pg_try_advisory_xact_lock(hashtextextended('curation_recommendation_tick',0)) then
    raise exception 'queue busy; refresh' using errcode='PT409';
  end if;
  if exists(select 1 from unnest(p_female_ids) f(id) where public.is_excluded(p_male,f.id)) then
    raise exception 'candidate excluded; refresh queue' using errcode='PT409';
  end if;
  return public.admin_set_queue_before_cycle_qa(p_male,p_female_ids,p_note);
end $$;

-- Rank once for the operator and the scheduled worker. Age of a pending like
-- prioritizes human review but never bypasses safety or minimum evidence.
create function after_matching.ranked(owner_id uuid) returns setof public.curation_recommendations
language sql stable set search_path=public,pg_temp as $$
  with priority as (select latest_date_preference(owner_id) pref,remaining_intro_signals(owner_id) remaining)
  select r.* from curation_recommendations r
  join eligible_profiles m on m.id=r.male_id and m.gender='male'
  join eligible_profiles f on f.id=r.female_id and f.gender='female'
  join profiles source on source.id=r.female_id cross join priority
  where r.male_id=owner_id and not is_excluded(r.male_id,r.female_id)
    and meeting_areas_overlap(m.id,f.id)
    and exists(select 1 from affinities a where a.from_id=r.female_id and a.to_id=r.male_id and a.verdict='like')
    and not exists(select 1 from after_matching.issued d where d.male_id=r.male_id and d.female_id=r.female_id)
    and not exists(select 1 from events e where e.user_id=r.male_id and e.name='intro_queue_expired'
       and e.props->>'female_id'=r.female_id::text)
    and not exists(select 1 from intros i where i.male_id=r.male_id and i.female_id=r.female_id)
    and not exists(select 1 from intro_queue q where q.male_id=r.male_id and q.female_id=r.female_id)
  order by (r.liked_at<now()-interval '72 hours') desc,
    published_date_matches(pref,source.profile_public_signals,source.profile_story is null,source.interests) desc,
    (case when cardinality(remaining)>0 then public_intro_topics(source) && remaining else false end) desc,
    r.score desc,r.liked_at,r.female_id
$$;

-- Only high-evidence pairs can be delivered automatically. Missing signals
-- still appear in ranked() for an operator. Never substitute a weaker card.
create function after_matching.decision(m uuid,f uuid) returns text
language plpgsql stable set search_path=public,pg_temp as $$
declare facts record;
begin
  if f is null then return 'empty'; end if;
  if not exists(select 1 from eligible_profiles where id=m and gender='male' and birth<=(now() at time zone 'Asia/Seoul')::date-interval '19 years')
     or not exists(select 1 from eligible_profiles where id=f and gender='female' and birth<=(now() at time zone 'Asia/Seoul')::date-interval '19 years')
     or not exists(select 1 from affinities where from_id=f and to_id=m and verdict='like')
     or is_excluded(m,f) or not meeting_areas_overlap(m,f)
     or exists(select 1 from intros where male_id=m and female_id=f)
     then return 'ineligible'; end if;
  if exists(select 1 from after_matching.issued where male_id=m and female_id=f)
     or exists(select 1 from events where user_id=m and name='intro_queue_expired' and props->>'female_id'=f::text)
     then return 'previous'; end if;
  if exists(select 1 from intro_queue where (male_id=m or female_id=f) and opened_at is null)
     or exists(select 1 from intros where (male_id=m or female_id=f) and closed_at is null)
     or exists(select 1 from meetings t join intros i on i.id=t.intro_id
        where (i.male_id=m or i.female_id=f) and t.completed_at is null and t.cancelled_at is null)
     then return 'busy'; end if;
  if exists(select 1 from first_intro_checks where member_id in(m,f) and next_check_at>now())
     then return 'review'; end if;
  select * into facts from after_matching.compare(m,f);
  if facts.goal_conflict then return 'goal'; end if;
  if facts.days=0 then return 'schedule'; end if;
  if facts.dimensions<2 then return 'evidence'; end if;
  return 'ready';
end $$;
-- Existing admin check (including MFA) is the only exposure of these aggregates.
create or replace function public.admin_curation_recommendations(p_male uuid)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare items jsonb; candidate uuid; mode_info jsonb;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  perform public.curation_recommendation_tick(p_male);
  select coalesce(jsonb_agg((to_jsonb(r)-'ordinality') || jsonb_build_object(
      'shadow_pick', case when sp.male_id is not null
        then after_matching.decision(r.male_id,r.female_id)='ready' else false end)
      order by r.ordinality),'[]'::jsonb)
    into items from after_matching.ranked(p_male) with ordinality r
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

create function after_matching.run_batch() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare mode_now text; target record; peer uuid; sent integer:=0; checked integer:=0;
  proposed integer:=0; card uuid; selected_women uuid[]:='{}'; locked_rows integer;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('curation_recommendation_tick',0)) then return 0; end if;
  select mode into mode_now from after_matching.policy where singleton for update;
  perform public.curation_recommendation_tick();
  delete from after_matching.shadow_picks;
  if mode_now in ('shadow','live') then
    for target in
      select male_id from curation_recommendations group by male_id order by min(liked_at),male_id
    loop
      exit when proposed>=50;
      checked:=checked+1;
      select female_id into peer from after_matching.ranked(target.male_id) limit 1;
      if peer is null or peer=any(selected_women) then continue; end if;
      -- Lock in ID order. Skip a pair under active review; never wait behind
      -- an in-flight profile change, consent withdrawal or verdict update.
      perform id from profiles where id in (target.male_id,peer) order by id for update skip locked;
      get diagnostics locked_rows=row_count;
      if locked_rows<>2 then continue; end if;
      perform 1 from affinities where from_id=peer and to_id=target.male_id and verdict='like' for update skip locked;
      if not found or after_matching.decision(target.male_id,peer)<>'ready' then continue; end if;
      proposed:=proposed+1;
      selected_women:=array_append(selected_women,peer);
      if mode_now='shadow' then
        insert into after_matching.shadow_picks(male_id,female_id) values(target.male_id,peer);
      elsif mode_now='live' then
        insert into intro_queue(male_id,female_id,position,curated_by,note)
          values(target.male_id,peer,1,null,'자동 소개 · 공개 답변과 호감 확인')
          on conflict(male_id,female_id) do nothing returning id into card;
        if card is null then continue; end if;
        perform promote_intro_queue(target.male_id);
        if not exists(select 1 from intro_queue where id=card and delivered_at is not null) then
          delete from intro_queue where id=card;
          continue;
        end if;
        sent:=sent+1;
        delete from curation_recommendations where male_id=target.male_id and female_id=peer;
      end if;
    end loop;
  end if;
  update after_matching.policy set last_run=clock_timestamp(),reviewed=checked,ready=proposed,delivered=sent where singleton;
  return sent;
end $$;
revoke all on all functions in schema after_matching from public,anon,authenticated,service_role;
revoke all on all tables in schema after_matching from public,anon,authenticated,service_role;
-- Reuse the one existing cron slot. Per-member reads never call run_batch.
select cron.schedule('curation_recommendations_15m','*/15 * * * *',
  $$select after_matching.run_batch();$$);
