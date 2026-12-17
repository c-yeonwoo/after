create or replace function public.home_state_v2() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare s jsonb:=home_state_before_first_intro(); candidate uuid:=(s->'candidate'->>'id')::uuid;
  curated text; evidence jsonb; w jsonb; pref text; followup jsonb;
begin
  if s->>'primary_state' in ('waiting','photos_pending') then
    select first_intro_wait(p) into w from profiles p where p.id=auth.uid();
    -- The member never sees inbound likes, supply counts, operator IDs or notes.
    if w->>'stage'='curation' then w:=jsonb_set(w,'{stage}','"supply"'); end if;
  elsif s->>'primary_state' in ('intro_available','intro_delivered') then
    if s->>'primary_state'='intro_delivered' and s->'me'->>'gender'='male' then
      select q.female_id,q.reason into candidate,curated from next_openable_card(auth.uid()) q;
    elsif candidate is not null and s->'me'->>'gender'='male' then
      select i.reason into curated from intros i where i.male_id=auth.uid() and i.female_id=candidate and i.closed_at is null;
    end if;
    if candidate is not null then evidence:=intro_reason_evidence(candidate,curated); end if;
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

-- Keep the existing 5-minute schedule and all check-in / cancellation rules.
-- No new delivery channel, external model call or private profile in the payload.
alter function public.meeting_lifecycle_tick() rename to meeting_lifecycle_before_haru;
revoke all on function public.meeting_lifecycle_before_haru() from public,anon,authenticated,service_role;

create function public.meeting_lifecycle_tick() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare previous_count integer; added integer;
begin
  previous_count := public.meeting_lifecycle_before_haru();
  update notifications n set last_error='schedule_superseded'
    where n.kind='haru_before_date' and n.last_error is distinct from 'schedule_superseded'
      and not exists(select 1 from meetings m where m.id=n.meeting_id
        and m.schedule_revision=n.schedule_revision and m.scheduled_at>now()
        and m.completed_at is null and second_date_pair_available(m.id));
  with due as (
    select m.id,i.male_id,i.female_id from meetings m join intros i on i.id=m.intro_id
    where m.scheduled_at>now() and m.scheduled_at<=now()+interval '2 hours'
      and m.confirmed_at is not null and m.cancelled_at is null and m.completed_at is null
      and (m.male_attendance_at is not null or m.female_attendance_at is not null
           or public.meeting_manually_confirmed(m.id))
      and public.second_date_pair_available(m.id)
      and exists(select 1 from app_settings where id and assistant_schedule_enabled)
    order by m.id for update of m skip locked
  )
  insert into notifications(user_id,kind,meeting_id,dispatch_state,sent_at)
    select member,'haru_before_date',d.id,'skipped',now() from due d
    cross join lateral unnest(array[d.male_id,d.female_id]) member
    on conflict (user_id,kind,meeting_id,event_version) do nothing;
  get diagnostics added=row_count;
  return previous_count+added;
end $$;
revoke all on function public.meeting_lifecycle_tick() from public,anon,authenticated;
grant execute on function public.meeting_lifecycle_tick() to service_role;
notify pgrst,'reload schema';
