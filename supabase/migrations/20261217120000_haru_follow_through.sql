-- One explicit preference, never the private review body. Skipping retains the
-- last choice. 'any' explicitly clears it, for both ranking and evidence.
alter table public.feedbacks drop constraint feedbacks_check,
  add constraint feedbacks_check check (next_preference is null or
    (met and next_preference in ('walk','coffee','meal','activity','listen','slow','daily','depth')));
alter table public.intro_priority_choices drop constraint intro_priority_choices_choice_check,
  add constraint intro_priority_choices_choice_check check(choice in ('walk','coffee','meal','activity','listen','slow','daily','depth','any'));

create or replace function public.effective_intro_priority(p_member uuid)
returns table(choice text, source text) language sql stable set search_path=public,pg_temp as $$
  select s.choice,s.source from (
    select c.choice,'edit' as source,c.changed_at as at from intro_priority_choices c where c.member_id=p_member
    union all
    (select f.next_preference,'feedback',f.created_at from feedbacks f
      where f.author_id=p_member and f.met and f.next_preference is not null order by f.created_at desc,f.id desc limit 1)
  ) s order by s.at desc, s.source limit 1
$$;

create or replace function public.submit_feedback_with_preference(
  p_meeting_id uuid, p_met boolean, p_result text, p_preference text, p_body text default null
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare prior public.feedbacks; receipt uuid;
begin
  if not public.is_meeting_participant(p_meeting_id) then
    raise exception 'not a participant' using errcode='42501';
  end if;
  if p_preference is null or not p_met or p_preference not in ('walk','coffee','meal','activity','listen','slow','daily','depth') then
    raise exception 'invalid preference' using errcode='22023';
  end if;
  -- Serialize with the existing submission RPC, including old clients without a preference.
  perform 1 from public.meetings where id=p_meeting_id for update;
  select * into prior from public.feedbacks where author_id=auth.uid() and meeting_id=p_meeting_id;
  if found and prior.next_preference is distinct from p_preference then
    raise exception 'feedback already submitted' using errcode='PT409';
  end if;
  receipt := public.submit_meeting_feedback(p_meeting_id,p_met,p_result,p_body);
  if prior.id is null then
    update public.feedbacks set next_preference=p_preference where id=receipt;
  end if;
  return receipt;
end $$;

create or replace function public.save_intro_priority(p_owner uuid,p_choice text) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_owner is distinct from auth.uid() or not exists(select 1 from profiles where id=auth.uid() and account_state='active' and role='member' for share) then
    raise exception 'active member required' using errcode='42501';
  end if;
  if p_choice is null or p_choice not in ('walk','coffee','meal','activity','listen','slow','daily','depth','any') then
    raise exception 'invalid priority' using errcode='22023';
  end if;
  insert into intro_priority_choices(member_id,choice) values(auth.uid(),p_choice)
    on conflict(member_id) do update set choice=excluded.choice,changed_at=clock_timestamp();
end $$;

create or replace function public.published_date_matches(pref text, signals jsonb, legacy boolean, interests text[]) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(
    case pref
      when 'listen' then jsonb_typeof(signals->'care')='array' and signals->'care' ? '이야기 들어주기'
      when 'slow' then jsonb_typeof(signals->'relationship_goal')='array' and signals->'relationship_goal' ? '천천히 알아가는 연애'
      when 'daily' then jsonb_typeof(signals->'closeness')='array' and signals->'closeness' ? '일상을 나눌 때'
      when 'depth' then jsonb_typeof(signals->'closeness')='array' and signals->'closeness' ? '생각을 깊이 나눌 때'
      else (jsonb_typeof(signals->'first_date')='array' and
    (signals->'first_date') ? (case pref when 'walk' then '함께 걷기' when 'coffee' then '짧게 커피'
      when 'meal' then '식사하며 대화' when 'activity' then '활동이나 체험' end))
    or (legacy and pref='walk' and '산책'=any(interests)) end, false)
$$;

create or replace function public.feedback_intro_reason(p_candidate uuid) returns text
language sql stable security definer set search_path=public,pg_temp as $$
  select case when e.choice in ('listen','slow','daily','depth') then
    (case when e.source='feedback' then '지난 만남 후 ' else '다음 소개에서 ' end) ||
    (case e.choice
      when 'listen' then '서로의 이야기를 들어주는 게 좋다고 하셨죠. 이분도 바쁜 날엔 이야기를 들어주는 배려가 좋대요.'
      when 'slow' then '서두르지 않는 만남을 원하셨죠. 이분도 천천히 알아가는 연애를 골랐어요.'
      when 'daily' then '소소한 일상을 나누고 싶다고 하셨죠. 이분도 그런 순간에 가까워진다고 해요.'
      when 'depth' then '깊은 대화를 원하셨죠. 이분도 서로의 생각을 깊이 나눌 때 가까워진대요.' end)
    when e.choice='walk' and not coalesce((p.profile_public_signals->'first_date') ? '함께 걷기',false) then
    '산책을 좋아하는 분을 눈여겨보셨죠. 이분도 공개 관심사에 산책을 적었어요.'
    when e.source='edit' then
    format('다음 소개에서 %s 우선해 달라고 하셨죠. 이분도 같은 첫 만남을 골랐어요.',
      case e.choice when 'walk' then '산책을' when 'coffee' then '커피를' when 'meal' then '식사를' when 'activity' then '함께하는 활동을' end)
    else feedback_intro_reason_before_priority(p_candidate) end
  from effective_intro_priority(auth.uid()) e join profiles p on p.id=p_candidate
  where published_date_matches(e.choice,p.profile_public_signals,p.profile_story is null,p.interests)
$$;

create or replace function public.intro_reason_evidence_before_reaction(p_peer uuid,p_curated text)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare n record; pref text; pref_source text; quote text; origin text; detail text;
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
  if feedback_intro_reason(p_peer) is not null then
    origin:='priority';
    quote:=case pref when 'walk' then '함께 걷기' when 'coffee' then '짧게 커피' when 'meal' then '식사하며 대화' when 'activity' then '활동이나 체험'
      when 'listen' then '이야기 들어주기' when 'slow' then '천천히 알아가는 연애'
      when 'daily' then '일상을 나눌 때' when 'depth' then '생각을 깊이 나눌 때' end;
    -- Old profiles used interest tags instead of explicit first-date answers.
    if pref='walk' and not coalesce(peer.profile_public_signals->'first_date' ? quote,false) then
      quote:='산책'; detail:='상대가 공개한 관심사';
    elsif pref in ('listen','slow','daily','depth') then detail:='상대가 공개한 관계 취향';
    else detail:='상대가 고른 첫 만남'; end if;
  elsif nullif(btrim(p_curated),'') is not null then
    origin:='curated'; detail:='운영 매니저가 두 프로필을 검토해 남긴 소개예요.';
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
    'peer_excerpt',excerpt)) || jsonb_build_object('reason',case when origin='selection' then '이번에 소개할 분이에요. 프로필에서 직접 알아보세요.' when origin='shared' then format('두 분의 프로필에서 ‘%s’라는 공통점을 찾았어요.',quote) else n.reason end,
    'source',origin,'label',detail,'quote',quote,'discounted',exists(select 1 from intro_signal_discounts d where d.member_id=auth.uid() and d.signal=quote));
end $$;

create or replace function public.intro_reason_evidence(p_peer uuid,p_curated text) returns jsonb
language plpgsql volatile security definer set search_path=public,pg_temp as $$
declare
  evidence jsonb := intro_reason_evidence_before_beta_followup(p_peer,p_curated);
  viewer uuid := auth.uid();
  first_review beta_second_intros;
  arrived timestamptz;
begin
  if evidence is null then return evidence; end if;
  if my_gender()='male' then
    if exists(select 1 from beta_male_card_views where reader_id=viewer and peer_id=p_peer) then return evidence; end if;
    perform id from profiles where id in(viewer,p_peer) and role='member' and account_state='active' order by id for share;
    if (select count(*) from profiles where id in(viewer,p_peer) and role='member' and account_state='active')<>2 then return evidence; end if;
    insert into beta_male_card_views values(viewer,p_peer) on conflict do nothing;
    if not found then return evidence; end if;
    arrived:=clock_timestamp();
  end if;
  select * into first_review from beta_second_intros where member_id=viewer and shown_at is null;
  if not found then return evidence; end if;
  if arrived is null then
    select first_shown_at into arrived from candidate_impressions where viewer_id=viewer and candidate_id=p_peer;
  end if;
  if arrived is null or arrived<=first_review.reviewed_at or exists (
      select 1 from feedbacks f join meetings m on m.id=f.meeting_id join intros i on i.id=m.intro_id where f.id=first_review.feedback_id
        and p_peer in(i.female_id,i.male_id)
    ) then return evidence; end if;

  update beta_second_intros set shown_at=clock_timestamp(), reflected=
    coalesce(evidence->>'priority_origin'='feedback',false) and first_review.feedback_id=(
      select f.id from feedbacks f where f.author_id=viewer and f.met and f.next_preference is not null order by f.created_at desc,f.id desc limit 1)
    where member_id=viewer and shown_at is null;
  return evidence;
end $$;

-- A mutual yes without recent overlapping availability opens coordination,
-- never an invented time. Don't rewrite existing member commitments.
alter table public.second_dates alter column proposed_at drop not null,
  add constraint second_date_confirmed_slot check (proposed_at is not null or not (male_ok or female_ok));

create or replace function public.submit_date_review(p_meeting_id uuid,p_met boolean,p_result text,
  p_arrange boolean,p_reason_fit text default null,p_preference text default null,p_body text default null)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare
  m meetings; i intros; f feedbacks; previous date_review_choices; receipt uuid;
  next_time timestamptz;
begin
  if not public.is_meeting_participant(p_meeting_id) then
    raise exception 'not a participant' using errcode='42501';
  end if;
  if p_arrange is null or (p_arrange and (p_result is distinct from 'again' or p_met is not true))
    or (p_reason_fit is not null and (not p_met or p_reason_fit not in ('yes','partly','no','unsure'))) then
    raise exception 'invalid review' using errcode='22023';
  end if;
  select * into strict m from meetings where id=p_meeting_id for update;
  select * into f from feedbacks where meeting_id=m.id and author_id=auth.uid();
  if found then
    select * into previous from date_review_choices where feedback_id=f.id;
    if not found or previous.arrange<>p_arrange or previous.reason_fit is distinct from p_reason_fit
       or f.next_preference is distinct from p_preference then
      raise exception 'feedback already submitted' using errcode='PT409';
    end if;
  end if;
  if p_preference is null then
    receipt:=public.submit_meeting_feedback(m.id,p_met,p_result,p_body);
  else
    receipt:=public.submit_feedback_with_preference(m.id,p_met,p_result,p_preference,p_body);
  end if;
  if f.id is not null then return receipt; end if;
  insert into date_review_choices values(receipt,p_reason_fit,p_arrange);
  if not p_arrange or not public.second_date_pair_available(m.id) then return receipt; end if;

  select * into strict i from intros where id=m.intro_id;
  if not exists(select 1 from feedbacks peer join date_review_choices c on c.feedback_id=peer.id
    where peer.meeting_id=m.id and peer.author_id=case when auth.uid()=i.male_id then i.female_id else i.male_id end
      and peer.met and c.arrange) then return receipt; end if;

  -- Only the common slot is shared. Raw availability stays with each member.
  select ((day::date + greatest(a.earliest_local,b.earliest_local)) at time zone 'Asia/Seoul') into next_time
  from meet_windows a join meet_windows b on b.user_id=i.female_id
  cross join generate_series((now() at time zone 'Asia/Seoul')::date+1,
    (now() at time zone 'Asia/Seoul')::date+14,interval '1 day') day
  where a.user_id=i.male_id and least(a.updated_at,b.updated_at)>now()-interval '14 days'
    and extract(isodow from day)::smallint=any(a.weekdays) and extract(isodow from day)::smallint=any(b.weekdays)
  order by day limit 1;
  insert into second_dates(meeting_id,proposed_at,place)
  values(m.id,next_time,nullif(left(btrim(m.place_name),120),''))
  on conflict do nothing;
  if found then perform public.notify_second_date(m.id,'second-date:opened'); end if;
  return receipt;
end $$;

create or replace function public.respond_second_date(p_meeting_id uuid,p_revision integer,p_action text,
  p_when timestamptz default null,p_place text default null)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare d second_dates; i intros; male boolean; event_name text;
begin
  if not public.is_meeting_participant(p_meeting_id) then raise exception 'not a participant' using errcode='42501'; end if;
  select * into d from second_dates where meeting_id=p_meeting_id for update;
  if not found or not public.second_date_pair_available(p_meeting_id) then
    raise exception 'unavailable' using errcode='42501';
  end if;
  if p_revision is distinct from d.revision or d.closed_at is not null then
    raise exception 'schedule changed' using errcode='PT409';
  end if;
  select j.* into strict i from meetings m join intros j on j.id=m.intro_id where m.id=p_meeting_id;
  male:=auth.uid()=i.male_id;
  if p_action='close' then
    if d.confirmed_at is not null and d.proposed_at<=now() then
      raise exception 'meeting already past' using errcode='PT409';
    end if;
    update second_dates set closed_at=now(),revision=revision+1 where meeting_id=p_meeting_id;
    event_name:='closed';
  elsif p_action='propose' and d.confirmed_at is null then
    p_place:=nullif(btrim(p_place),'');
    if p_when is null or not isfinite(p_when) or p_when<=now() or p_place is null or char_length(p_place)>120 then
      raise exception 'invalid proposal' using errcode='22023';
    end if;
    update second_dates set proposed_at=p_when,place=p_place,revision=revision+1,
      male_ok=male,female_ok=not male where meeting_id=p_meeting_id;
    event_name:='proposal';
  elsif p_action='accept' then
    if d.confirmed_at is not null then return; end if;
    if d.proposed_at is null or d.proposed_at<=now() or d.place is null then raise exception 'new proposal needed' using errcode='PT409'; end if;
    update second_dates set male_ok=male_ok or male,female_ok=female_ok or not male,
      confirmed_at=case when (male_ok or male) and (female_ok or not male) then now() end
      where meeting_id=p_meeting_id returning * into d;
    if d.confirmed_at is not null then event_name:='confirmed'; end if;
  else raise exception 'invalid action' using errcode='22023';
  end if;
  if event_name is not null then perform public.notify_second_date(p_meeting_id,'second-date:'||event_name||':'||p_revision); end if;
end $$;

notify pgrst,'reload schema';
