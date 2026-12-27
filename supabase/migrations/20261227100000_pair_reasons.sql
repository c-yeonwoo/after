-- One introduction reason per pair, written before anyone sees the card.
--
-- The reason used to live on intro_queue, so it could only be written after the
-- woman's like and after the card had been sent, and a woman never saw one.
-- Both people read the same sentence. It must therefore never hint at a like.
--
-- Freshness is decided when the sentence is read, not by a trigger: each side's
-- public writing is fingerprinted at approval, and a reason whose fingerprint no
-- longer matches is hidden from members and listed for the operator to recheck.

create table public.pair_reasons (
  male_id uuid not null references public.profiles(id) on delete cascade,
  female_id uuid not null references public.profiles(id) on delete cascade,
  reason text not null check (char_length(btrim(reason)) between 1 and 120),
  -- operator: written by a person. reviewed: drafted by the assistant, approved by a person.
  origin text not null check (origin in ('operator','reviewed')),
  male_hash text not null,
  female_hash text not null,
  updated_at timestamptz not null default now(),
  primary key (male_id,female_id),
  check (male_id<>female_id)
);
create index pair_reasons_female on public.pair_reasons(female_id);
alter table public.pair_reasons enable row level security;
revoke all on public.pair_reasons from public,anon,authenticated;
comment on table public.pair_reasons is
  '두 회원이 함께 읽는 소개 이유. 공개 글이 바뀌면 숨기고 운영자가 다시 확인한다.';

alter table public.intros add column reason_origin text
  check (reason_origin in ('operator','reviewed'));
comment on column public.intros.reason is '소개를 열 때 보였던 이유의 사본. 두 참여자가 읽는다.';
comment on column public.intros.reason_origin is '이유를 쓴 주체. 이 칸이 생기기 전 소개는 비어 있다.';

-- Everything about one person that an operator could have relied on, including the
-- original answers shown beside the story: a member who takes an answer back must
-- not keep it alive in a sentence. Republishing the same words only moves
-- publishedRevision, so that alone is not a change.
create function public.pair_reason_side_hash(p public.profiles) returns text
language sql stable set search_path=public,pg_temp as $$
  select encode(extensions.digest(jsonb_build_object(
    'job',p.job,'mbti',p.mbti,'smoking',p.smoking,'drinking',p.drinking,
    'headline',p.headline,'intro',p.intro,
    'story',p.profile_story-'publishedRevision','signals',p.profile_public_signals,
    'answers',jsonb_build_array(p.evening_note,p.known_as,p.topic_note),
    'legacy',case when p.profile_story is null then jsonb_build_array(
      p.match_note,p.interests,p.match_tags,p.topics,p.details) end
  )::text,'sha256'),'hex')
$$;
revoke all on function public.pair_reason_side_hash(public.profiles) from public,anon,authenticated;

-- Carry over sentences on cards that have not been opened yet.
insert into public.pair_reasons(male_id,female_id,reason,origin,male_hash,female_hash)
select q.male_id,q.female_id,btrim(q.reason),
  case when a.male_id is null then 'operator' else 'reviewed' end,
  public.pair_reason_side_hash(m),public.pair_reason_side_hash(f)
from public.intro_queue q
join public.profiles m on m.id=q.male_id join public.profiles f on f.id=q.female_id
left join public.pair_reason_approvals a on a.male_id=q.male_id and a.female_id=q.female_id
  and a.reason_hash=encode(extensions.digest(q.reason,'sha256'),'hex')
where q.opened_at is null and nullif(btrim(q.reason),'') is not null;
-- An older introduction without a matching approval stays unlabelled: we no longer know who wrote it.
update public.intros i set reason_origin='reviewed' from public.pair_reason_approvals a
where a.male_id=i.male_id and a.female_id=i.female_id
  and a.reason_hash=encode(extensions.digest(i.reason,'sha256'),'hex');

drop trigger profiles_invalidate_pair_reasons on public.profiles;
drop function public.invalidate_unopened_pair_reasons();
drop function public.admin_set_queue_reason(uuid,uuid,text);
drop table public.pair_reason_approvals;
alter table public.intro_queue drop column reason;

create or replace function public.erase_curation_drafts_on_withdraw() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.account_state='withdrawn' and old.account_state is distinct from 'withdrawn' then
    delete from public.pair_brief_drafts where male_id=new.id or female_id=new.id;
    delete from public.curation_recommendations where male_id=new.id or female_id=new.id;
    delete from public.pair_reasons where male_id=new.id or female_id=new.id;
    -- The copy kept with an opened introduction also describes this person.
    update public.intros set reason=null,reason_origin=null
     where (male_id=new.id or female_id=new.id) and reason is not null;
  end if;
  return new;
end $$;

-- ─────────────────── What members read ───────────────────

create function public.current_pair_reason(p_male uuid,p_female uuid)
returns table(reason text,origin text)
language sql stable set search_path=public,pg_temp as $$
  select r.reason,r.origin from pair_reasons r
    join profiles m on m.id=r.male_id join profiles f on f.id=r.female_id
   where r.male_id=p_male and r.female_id=p_female
     and r.male_hash=pair_reason_side_hash(m) and r.female_hash=pair_reason_side_hash(f)
$$;
revoke all on function public.current_pair_reason(uuid,uuid) from public,anon,authenticated;

-- The signed-in member's view of the pair. An opened introduction keeps the
-- sentence it was opened with, even when that sentence was empty.
create function public.viewer_pair_reason(p_peer uuid) returns table(reason text,origin text)
language sql stable set search_path=public,pg_temp as $$
  with pair as (
    select case when me.gender='male' then me.id else p_peer end as male_id,
           case when me.gender='male' then p_peer else me.id end as female_id
      from profiles me where me.id=auth.uid()
  )
  select i.reason,i.reason_origin from pair join intros i using(male_id,female_id)
   where i.closed_at is null and nullif(btrim(i.reason),'') is not null
  union all
  select r.reason,r.origin from pair cross join lateral current_pair_reason(pair.male_id,pair.female_id) r
   where not exists(select 1 from intros i where i.male_id=pair.male_id and i.female_id=pair.female_id)
$$;
revoke all on function public.viewer_pair_reason(uuid) from public,anon,authenticated;

-- A person's sentence now comes before the fixed wording for a saved preference.
create or replace function public.intro_reading_note(p_candidate uuid,p_curated text)
returns table(shared text[],reason text)
language sql stable set search_path=public,pg_temp as $$
  select facts.items, coalesce(nullif(btrim(p_curated),''),public.feedback_intro_reason(peer.id),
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

create or replace function public.intro_reason_evidence_before_reaction(p_peer uuid,p_curated text)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare n record; pref text; pref_source text; quote text; origin text; detail text; author text;
  peer profiles; headline_only boolean; excerpt text; date_signal text;
begin
  select * into n from intro_reading_note(p_peer,p_curated);
  if n.reason is null then return null; end if;
  select choice,source into pref,pref_source from effective_intro_priority(auth.uid());
  select * into strict peer from profiles where id=p_peer;
  -- A closed, historical introduction does not unlock a new teaser.
  headline_only := my_gender()='male' and not exists(
    select 1 from intros where male_id=auth.uid() and female_id=p_peer and closed_at is null
  );
  if nullif(btrim(p_curated),'') is not null then
    origin:='curated';
    select v.origin into author from viewer_pair_reason(p_peer) v;
    detail:=case author when 'operator' then '운영팀이 두 분의 프로필을 읽고 썼어요.'
      when 'reviewed' then '에피가 두 분의 공개 글로 쓰고, 운영팀이 근거를 확인했어요.'
      else '애프터 운영팀이 이번 소개를 위해 확인한 내용이에요.' end;
  elsif feedback_intro_reason(p_peer) is not null then
    origin:='priority';
    quote:=case pref when 'walk' then '함께 걷기' when 'coffee' then '짧게 커피' when 'meal' then '식사하며 대화' when 'activity' then '활동이나 체험'
      when 'listen' then '이야기 들어주기' when 'slow' then '천천히 알아가는 연애'
      when 'daily' then '일상을 나눌 때' when 'depth' then '생각을 깊이 나눌 때' end;
    -- Old profiles used interest tags instead of explicit first-date answers.
    if pref='walk' and not coalesce(peer.profile_public_signals->'first_date' ? quote,false) then
      quote:='산책'; detail:='상대가 공개한 관심사';
    elsif pref in ('listen','slow','daily','depth') then detail:='상대가 공개한 관계 취향';
    else detail:='상대가 고른 첫 만남'; end if;
  elsif cardinality(n.shared)>0 then
    origin:='shared';
    select item into quote from unnest(n.shared) with ordinality as topics(item,ord)
     order by exists(select 1 from intro_signal_discounts d where d.member_id=auth.uid() and d.signal=item),ord limit 1;
    -- Prefer a concrete piece of a shared first-date answer over a generic tag.
    -- A member's explicit discount always takes precedence.
    select s.item,matched.words into date_signal,excerpt
      from unnest(n.shared) with ordinality as s(item,ord)
      cross join lateral (select intro_answer_excerpt(peer,s.item,headline_only) as words) matched
     where s.item in ('함께 걷기','짧게 커피','식사하며 대화','활동이나 체험')
       and not exists(select 1 from intro_signal_discounts d where d.member_id=auth.uid() and d.signal=s.item)
       and matched.words is not null
     order by s.ord limit 1;
    quote:=coalesce(date_signal,quote);
    detail:='두 사람의 공개 프로필에서 겹친 답';
  elsif peer.profile_public_signals->'first_date' ? '함께 걷기' then
    origin:='public'; quote:='함께 걷기'; detail:='상대가 고른 첫 만남';
  elsif peer.profile_public_signals->'first_date' ? '짧게 커피' then
    origin:='public'; quote:='짧게 커피'; detail:='상대가 고른 첫 만남';
  else
    origin:='selection'; detail:='이번 소개에는 별도로 기록된 공통점이 없어요.';
  end if;
  if origin in ('priority','shared','public') and excerpt is null then
    excerpt:=intro_answer_excerpt(peer,quote,headline_only);
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'priority_origin',case when origin='priority' then pref_source end,
    'reason_origin',author,
    'peer_excerpt',excerpt,
    'talking_point',case when not headline_only then after_matching.talking_point(
      (select profile_public_signals from public.profiles where id=auth.uid()),peer.profile_public_signals) end)) || jsonb_build_object('reason',case when origin='selection' then '이번에 소개할 분이에요. 프로필에서 직접 알아보세요.' when origin='shared' then format('두 분의 프로필에서 ‘%s’라는 공통점을 찾았어요.',quote) else n.reason end,
    'source',origin,'label',detail,'quote',quote,'discounted',exists(select 1 from intro_signal_discounts d where d.member_id=auth.uid() and d.signal=quote));
end $$;

create or replace function public.next_candidate_with_evidence() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare candidate public.public_profiles; curated text;
begin
  select * into candidate from next_candidate();
  if candidate.id is null then return null; end if;
  select v.reason into curated from viewer_pair_reason(candidate.id) v;
  return to_jsonb(candidate) || jsonb_build_object('evidence',intro_reason_evidence(candidate.id,curated));
end $$;

create or replace function public.intro_teaser()
returns table(age integer,job text,headline text,shared text[],reason text,delivered integer)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null then
    raise exception 'unauthenticated' using errcode='28000';
  end if;
  if my_gender() <> 'male' then
    raise exception 'only male users receive introductions' using errcode='42501';
  end if;

  if exists (select 1 from intros i where i.male_id=viewer and i.closed_at is null) then
    return;
  end if;

  return query
    select date_part('year',age(current_date,peer.birth))::integer, peer.job, peer.headline,
           note.shared, note.reason,
           (select count(*)::integer from intro_queue q where q.male_id=viewer
               and q.opened_at is null and q.delivered_at is not null and q.expires_at>now())
      from next_openable_card(viewer) card
      join profiles peer on peer.id=card.female_id
      left join lateral viewer_pair_reason(peer.id) written on true
      cross join lateral public.intro_reading_note(peer.id,written.reason) note;
end $$;

create or replace function public.intro_teaser_with_evidence() returns jsonb
language sql security definer set search_path=public,pg_temp as $$
  select to_jsonb(t) || jsonb_build_object('evidence',
      intro_reason_evidence(c.female_id,(select v.reason from viewer_pair_reason(c.female_id) v)))
    from intro_teaser() t cross join lateral next_openable_card(auth.uid()) c
$$;

create or replace function public.home_state_before_first_intro() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  state jsonb := public.home_state_v2_before_intro_reason();
  candidate uuid := (state->'candidate'->>'id')::uuid;
  written text;
  reason text;
begin
  if state->>'primary_state'='intro_delivered' and state->'me'->>'gender'='male' then
    select t.reason into reason from public.intro_teaser() t;
  elsif state->>'primary_state'='intro_available' then
    select v.reason into written from public.viewer_pair_reason(candidate) v;
    if state->'me'->>'gender'='male' then
      select note.reason into reason from public.intros i
        cross join lateral public.intro_reading_note(i.female_id,written) note
       where i.male_id=auth.uid() and i.female_id=candidate and i.closed_at is null;
    else
      reason := coalesce(written,public.feedback_intro_reason(candidate));
    end if;
  end if;
  return state || jsonb_build_object('viewer_intro_reason',reason);
end $$;

create or replace function public.home_state_v2() returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare s jsonb:=home_state_before_first_intro(); candidate uuid:=(s->'candidate'->>'id')::uuid;
  curated text; evidence jsonb; w jsonb; pref text; followup jsonb;
begin
  if s->>'primary_state' in ('waiting','photos_pending') then
    select first_intro_wait(p) into w from profiles p where p.id=auth.uid();
    -- The member never sees inbound likes, supply counts, operator IDs or notes.
    if w->>'stage'='curation' then w:=jsonb_set(w,'{stage}','"supply"'); end if;
  elsif s->>'primary_state' in ('intro_available','intro_delivered') then
    if s->>'primary_state'='intro_delivered' and s->'me'->>'gender'='male' then
      select q.female_id into candidate from next_openable_card(auth.uid()) q;
    end if;
    if candidate is not null then
      select v.reason into curated from viewer_pair_reason(candidate) v;
      evidence:=intro_reason_evidence(candidate,curated);
    end if;
  end if;
  select e.choice into pref from effective_intro_priority(auth.uid()) e;
  -- Never test whether the *peer* has left a review. Only a mutual plan is
  -- shared. In all other cases the prompt depends exclusively on my own review.
  if s->>'primary_state' not in ('account_unavailable','report_response_required') then
    select jsonb_build_object('meetingId',m.id,'state',
      case when d.confirmed_at is not null then 'confirmed'
           when (case when auth.uid()=i.male_id then d.male_ok else d.female_ok end) then 'waiting'
           else 'mutual' end)
      into followup
      from second_dates d join meetings m on m.id=d.meeting_id join intros i on i.id=m.intro_id
      where auth.uid() in(i.male_id,i.female_id) and d.closed_at is null
        and (d.proposed_at>now() or (d.confirmed_at is null and m.scheduled_at>now()-interval '14 days'))
        and second_date_pair_available(m.id)
      order by d.confirmed_at nulls first,d.proposed_at,m.id limit 1;
    if followup is null then
      select jsonb_build_object('meetingId',m.id,'state','review') into followup
      from meetings m join intros i on i.id=m.intro_id
      where auth.uid() in (i.male_id,i.female_id) and m.scheduled_at>now()-interval '7 days'
        and meeting_feedback_due_at(m.scheduled_at)<=now() and second_date_pair_available(m.id)
        and not exists(select 1 from feedbacks f where f.meeting_id=m.id and f.author_id=auth.uid())
      order by m.scheduled_at desc,m.id limit 1;
    end if;
  end if;
  return s || jsonb_build_object('haru_followup',followup,'first_intro_wait',w,'intro_evidence',evidence,'intro_priority',pref);
end $$;

create or replace function public.open_intro() returns public.intros
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_uid    uuid := auth.uid();
  v_intro  intros;
  v_card   intro_queue;
  v_ticket tickets;
  v_beta   boolean;
  v_reason record;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '28000';
  end if;
  if my_gender() <> 'male' then
    raise exception 'only male users receive introductions' using errcode = '42501';
  end if;

  select * into v_intro from intros
   where male_id = v_uid and closed_at is null;
  if found then return v_intro; end if;

  select q.* into v_card from intro_queue q
   where q.id = (select id from next_openable_card(v_uid))
   for update skip locked;
  if not found then
    raise exception 'no eligible candidate' using errcode = 'P0002';
  end if;

  select payments_enabled is false into v_beta from app_settings where id;
  if v_beta then
    select * into v_ticket from tickets
     where user_id = v_uid and state = 'unused' and kind = 'intro'
       and price_krw = 0 and expires_at > now() and not refund_locked
     order by expires_at, issued_at
     limit 1 for update skip locked;
    if v_ticket.id is null then
      insert into tickets(user_id, kind, price_krw, payment_id)
      values (v_uid, 'intro', 0, 'beta-intro-card:' || v_card.id::text)
      on conflict (payment_id) where payment_id is not null do nothing
      returning * into v_ticket;
      if v_ticket.id is null then
        select * into v_ticket from tickets
         where payment_id = 'beta-intro-card:' || v_card.id::text
         for update;
      end if;
      insert into events(user_id, name, props)
      values (v_uid, 'beta_intro_issued', jsonb_build_object('queue_id', v_card.id));
    end if;
  else
    select * into v_ticket from tickets
     where user_id = v_uid and state = 'unused' and kind = 'intro'
       and expires_at > now() and not refund_locked
     order by expires_at, issued_at
     limit 1 for update skip locked;
  end if;

  if v_ticket.id is null or v_ticket.state <> 'unused' or v_ticket.user_id <> v_uid then
    raise exception 'no unused intro ticket' using errcode = 'P0003';
  end if;

  select r.reason, r.origin into v_reason from current_pair_reason(v_uid, v_card.female_id) r;
  insert into intros (male_id, female_id, curated_by, reason, reason_origin)
  values (v_uid, v_card.female_id, v_card.curated_by, v_reason.reason, v_reason.origin)
  returning * into v_intro;

  update tickets set state = 'used', used_at = now(), intro_id = v_intro.id
   where id = v_ticket.id;
  update intro_queue set opened_at = now() where id = v_card.id;
  perform promote_intro_queue(v_uid);

  insert into events (user_id, name, props)
  values (v_uid, 'intro_opened',
          jsonb_build_object('intro_id', v_intro.id, 'ticket_id', v_ticket.id,
                             'curated_by', v_card.curated_by,
                             'had_reason', v_reason.reason is not null));
  return v_intro;
end $$;

-- ─────────────────── What the operator reads and writes ───────────────────

create or replace function public.admin_queue(p_male uuid)
returns table(female_id uuid,queue_position integer,name text,photo_url text,photo_state photo_state,birth date,job text,mbti text,smoking text,drinking text,religion text,hub_id text,headline text,intro text,interests text[],match_tags text[],topics text[],details jsonb,delivered_at timestamptz,expires_at timestamptz,note text,curator_name text,reason text)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;

  return query
  select q.female_id, q.position, p.name, p.photo_url, p.photo_state, p.birth, p.job,
         p.mbti, p.smoking, p.drinking, p.religion, p.hub_id, p.headline, p.intro,
         p.interests, p.match_tags, p.topics, p.details,
         q.delivered_at, q.expires_at, q.note, c.name,
         (select r.reason from current_pair_reason(q.male_id,q.female_id) r)
    from intro_queue q
    join profiles p on p.id = q.female_id
    left join profiles c on c.id = q.curated_by
   where q.male_id = p_male and q.opened_at is null
   order by q.position, q.created_at;
end $$;

-- Pairs that may still be introduced. Photo review is not required: the whole
-- point is to finish the sentence before approving the photos. A pair kept apart
-- by someone's private condition stays in the list, because leaving it out would
-- tell the operator about that condition.
create function public.pair_reason_pairs(p_members uuid[])
returns table(male_id uuid,female_id uuid,liked boolean,status text,reason text,origin text)
language sql stable set search_path=public,pg_temp as $$
  select m.id,f.id,a.verdict is not null,
    case when r.male_id is null then 'missing'
         when r.male_hash=pair_reason_side_hash(m) and r.female_hash=pair_reason_side_hash(f) then 'ready'
         else 'stale' end,
    r.reason,r.origin
  from profiles m join profiles f on f.gender='female'
  left join affinities a on a.from_id=f.id and a.to_id=m.id
  left join pair_reasons r on r.male_id=m.id and r.female_id=f.id
  where m.gender='male'
    and (p_members is null or m.id=any(p_members) or f.id=any(p_members))
    and m.role='member' and m.account_state='active' and m.onboarding_step=7 and m.paused_at is null
    and f.role='member' and f.account_state='active' and f.onboarding_step=7 and f.paused_at is null
    and (a.verdict is null or a.verdict='like')
    and not is_excluded(m.id,f.id)
    and not exists(select 1 from intros i where i.male_id=m.id and i.female_id=f.id)
    and meeting_areas_overlap(m.id,f.id)
$$;
revoke all on function public.pair_reason_pairs(uuid[]) from public,anon,authenticated;

create function public.admin_pair_reasons(p_member uuid default null,p_limit integer default 200)
returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare result jsonb;
begin
  if not is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_limit is null or p_limit not between 0 and 500 then
    raise exception 'invalid limit' using errcode='22023';
  end if;
  with pairs as materialized (
    select * from pair_reason_pairs(case when p_member is null then null else array[p_member] end)
  ), page as (
    select p.*,m.name as male_name,f.name as female_name,
      row_number() over(order by case p.status when 'stale' then 0 when 'missing' then 1 else 2 end,
        p.liked desc,f.created_at,f.id,m.created_at,m.id) as place
    from pairs p join profiles m on m.id=p.male_id join profiles f on f.id=p.female_id
    order by place limit p_limit
  )
  select jsonb_build_object(
    'ready',(select count(*) from pairs where status='ready'),
    'stale',(select count(*) from pairs where status='stale'),
    'missing',(select count(*) from pairs where status='missing'),
    'items',coalesce((select jsonb_agg(jsonb_build_object('male_id',male_id,'female_id',female_id,
      'male_name',male_name,'female_name',female_name,'liked',liked,'status',status,
      'reason',reason,'origin',origin) order by place) from page),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.admin_pair_reasons(uuid,integer) from public,anon;
grant execute on function public.admin_pair_reasons(uuid,integer) to authenticated;

create function public.admin_pair_reason_progress(p_members uuid[])
returns table(member_id uuid,ready integer,total integer)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_members is null or cardinality(p_members)>500 then
    raise exception 'invalid members' using errcode='22023';
  end if;
  return query
  with pairs as materialized (select * from pair_reason_pairs(p_members))
  select u.id,count(*) filter(where p.status='ready')::integer,count(p.male_id)::integer
  from unnest(p_members) u(id) left join pairs p on u.id in(p.male_id,p.female_id)
  group by u.id;
end $$;
revoke all on function public.admin_pair_reason_progress(uuid[]) from public,anon;
grant execute on function public.admin_pair_reason_progress(uuid[]) to authenticated;

-- Original answers are limited to those the member chose to publish: the
-- publication trigger already erases the rest. Profiles written before the
-- interview have no answers to compare with.
create function public.pair_reason_person(p public.profiles) returns jsonb
language sql stable set search_path=public,pg_temp as $$
  select jsonb_build_object('id',p.id,'name',p.name,
    'age',date_part('year',age((now() at time zone 'Asia/Seoul')::date,p.birth))::integer,
    'job',p.job,'mbti',p.mbti,'smoking',p.smoking,'drinking',p.drinking,
    'headline',p.headline,'summary',p.intro,'signals',p.profile_public_signals,
    'interests',case when p.profile_story is null then p.interests else '{}' end,
    'topics',case when p.profile_story is null then p.topics else '{}' end,
    'interviewed',p.profile_story is not null,
    'sections',coalesce((select jsonb_agg(jsonb_build_object('id',s->>'id','question',s->>'question',
        'answer',s->>'answer') order by ord)
      from jsonb_array_elements(case when jsonb_typeof(p.profile_story->'sections')='array'
        then p.profile_story->'sections' else '[]'::jsonb end) with ordinality sections(s,ord)),'[]'::jsonb),
    'answers',case when p.profile_story is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id',a.id,'text',a.words,'verified',
        coalesce((select bool_and((a.id||':'||line.ord)=any(p.verified_intro_answer_ids))
          from regexp_split_to_table(a.words,'[.!。！\n]+') with ordinality line(words,ord)
          where char_length(btrim(line.words))>=5),false)) order by a.place)
      from (values('daily_life',p.evening_note,1),('getting_closer',p.known_as,2),
        ('conversation',p.topic_note,3)) a(id,words,place)
      where nullif(btrim(a.words),'') is not null),'[]'::jsonb) end)
$$;
revoke all on function public.pair_reason_person(public.profiles) from public,anon,authenticated;

create function public.admin_pair_reason_detail(p_male uuid,p_female uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare m profiles; f profiles; r pair_reasons; mh text; fh text;
begin
  if not is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  select * into m from profiles where id=p_male and gender='male' and role='member' and account_state='active';
  select * into f from profiles where id=p_female and gender='female' and role='member' and account_state='active';
  if m.id is null or f.id is null then raise exception 'pair not found' using errcode='P0002'; end if;
  select * into r from pair_reasons where male_id=p_male and female_id=p_female;
  mh:=pair_reason_side_hash(m); fh:=pair_reason_side_hash(f);
  return jsonb_build_object('source',mh||':'||fh,'reason',r.reason,'origin',r.origin,
    'male_changed',coalesce(r.male_hash<>mh,false),'female_changed',coalesce(r.female_hash<>fh,false),
    'opened',exists(select 1 from intros where male_id=p_male and female_id=p_female),
    'male',pair_reason_person(m),'female',pair_reason_person(f));
end $$;
revoke all on function public.admin_pair_reason_detail(uuid,uuid) from public,anon;
grant execute on function public.admin_pair_reason_detail(uuid,uuid) to authenticated;

-- Shared by the operator's own sentence and an approved draft. Profiles are locked
-- so the fingerprint is the writing the operator actually read.
create function public.store_pair_reason(p_male uuid,p_female uuid,p_reason text,p_origin text,p_source text)
returns void language plpgsql set search_path=public,pg_temp as $$
declare m profiles; f profiles; mh text; fh text; had text;
begin
  perform 1 from profiles where id in(p_male,p_female) order by id for share;
  select * into m from profiles where id=p_male and gender='male' and role='member' and account_state='active';
  select * into f from profiles where id=p_female and gender='female' and role='member' and account_state='active';
  if m.id is null or f.id is null then raise exception 'pair not found' using errcode='P0002'; end if;
  mh:=pair_reason_side_hash(m); fh:=pair_reason_side_hash(f);
  if p_source is distinct from mh||':'||fh then
    raise exception 'profile changed; read again' using errcode='PT409';
  end if;
  if exists(select 1 from intros where male_id=p_male and female_id=p_female) then
    raise exception 'introduction already opened' using errcode='PT409';
  end if;
  select reason into had from pair_reasons where male_id=p_male and female_id=p_female for update;
  if p_reason is null then
    delete from pair_reasons where male_id=p_male and female_id=p_female;
  else
    insert into pair_reasons(male_id,female_id,reason,origin,male_hash,female_hash)
    values(p_male,p_female,p_reason,p_origin,mh,fh)
    on conflict(male_id,female_id) do update set reason=excluded.reason,origin=excluded.origin,
      male_hash=excluded.male_hash,female_hash=excluded.female_hash,updated_at=now();
  end if;
  -- The sentence describes two members, so the audit trail records the act only.
  insert into admin_actions(actor_id,kind,target_user,target_ref,note)
  values(auth.uid(),'set_queue_reason',p_male,p_female,'소개 이유 '||case
    when p_reason is null then '지움' when p_origin='reviewed' and had is distinct from p_reason then '초안 승인'
    when had is null then '작성' when had=p_reason then '다시 확인' else '수정' end);
end $$;
revoke all on function public.store_pair_reason(uuid,uuid,text,text,text) from public,anon,authenticated;

create function public.admin_save_pair_reason(p_male uuid,p_female uuid,p_reason text,p_source text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare words text:=nullif(btrim(regexp_replace(p_reason,'\s+',' ','g')),''); prior text;
begin
  if not is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if char_length(words)>120 then raise exception 'reason too long' using errcode='22023'; end if;
  -- Editing a draft does not make it the operator's own sentence. Clearing it first does.
  select origin into prior from pair_reasons where male_id=p_male and female_id=p_female;
  perform store_pair_reason(p_male,p_female,words,coalesce(prior,'operator'),p_source);
end $$;
revoke all on function public.admin_save_pair_reason(uuid,uuid,text,text) from public,anon;
grant execute on function public.admin_save_pair_reason(uuid,uuid,text,text) to authenticated;

-- A verified draft can be approved before the card is queued, so the reason is
-- in place when the card goes out.
create or replace function public.admin_apply_pair_reason(p_male uuid,p_female uuid,p_source_hash text,p_run_id bigint)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare c jsonb; d public.pair_brief_drafts; reason text; source text;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  -- Serialize publication with profile edits; re-check after acquiring both.
  perform 1 from public.profiles where id in (p_male,p_female) order by id for share;
  c:=public.pair_brief_context(p_male,p_female);
  if c is null or c->>'source_hash' is distinct from p_source_hash then
    raise exception 'profile changed; generate again' using errcode='PT409';
  end if;
  select * into d from public.pair_brief_drafts where male_id=p_male and female_id=p_female
    and source_hash=p_source_hash and ai_run_id=p_run_id and created_at>now()-interval '24 hours' for share;
  reason:=btrim(d.brief->'recommendation'->>'text');
  if d.ai_run_id is null or char_length(coalesce(reason,'')) not between 20 and 120
     or not coalesce((d.brief->>'verified')::boolean,false)
     or not exists(select 1 from public.ai_runs where id=d.ai_run_id and status='success') then
    raise exception 'verified recommendation required' using errcode='22023';
  end if;
  select public.pair_reason_side_hash(m)||':'||public.pair_reason_side_hash(f) into source
    from public.profiles m,public.profiles f where m.id=p_male and f.id=p_female;
  perform public.store_pair_reason(p_male,p_female,reason,'reviewed',source);
  return reason;
end $$;
