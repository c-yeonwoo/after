-- Historical 'again' answers were collected under a private-feedback promise.
-- A receipt here proves the member answered the new, disclosed mutual-introduction question.
create table public.date_review_choices (
  feedback_id uuid primary key references public.feedbacks(id) on delete cascade,
  reason_fit text check (reason_fit in ('yes','partly','no','unsure')),
  arrange boolean not null
);
create table public.second_dates (
  meeting_id uuid primary key references public.meetings(id) on delete cascade,
  proposed_at timestamptz not null,
  place text check (char_length(place) between 1 and 120),
  revision integer not null default 1,
  male_ok boolean not null default false,
  female_ok boolean not null default false,
  confirmed_at timestamptz,
  closed_at timestamptz,
  check ((confirmed_at is not null) = (male_ok and female_ok))
);
alter table public.date_review_choices enable row level security;
alter table public.second_dates enable row level security;
revoke all on public.date_review_choices, public.second_dates from public, anon, authenticated;

create function public.second_date_pair_available(p_meeting_id uuid)
returns boolean language sql stable security definer set search_path=public, pg_temp as $$
  select exists (select 1 from meetings m join intros i on i.id=m.intro_id
    join profiles a on a.id=i.male_id and a.account_state='active'
    join profiles b on b.id=i.female_id and b.account_state='active'
    where m.id=p_meeting_id and m.confirmed_at is not null and m.cancelled_at is null
      and not public.is_excluded(a.id,b.id)
      and not exists (select 1 from no_show_reports r where r.meeting_id=m.id and r.state='pending'))
$$;
revoke all on function public.second_date_pair_available(uuid) from public, anon, authenticated;

-- Private review data never enters notifications, provider prompts, or the shared room.
create function public.notify_second_date(p_meeting_id uuid, p_event text)
returns void language sql security definer set search_path=public, pg_temp as $$
  insert into notifications(user_id,kind,meeting_id,event_version,dispatch_state,sent_at)
  select u.id,'second_date_update',m.id,p_event,'skipped',now()
  from meetings m join intros i on i.id=m.intro_id
  cross join lateral (values(i.male_id),(i.female_id)) u(id)
  where m.id=p_meeting_id
  on conflict (user_id,kind,meeting_id,event_version) do nothing
$$;
revoke all on function public.notify_second_date(uuid,text) from public, anon, authenticated;

-- An undecided attendee can leave a review without expressing interest or rejection.
create or replace function public.submit_meeting_feedback(p_meeting_id uuid,p_met boolean,p_result text,p_body text default null)
  returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare m public.meetings; f public.feedbacks;
begin
  if not public.is_meeting_participant(p_meeting_id) then raise exception 'not a participant' using errcode='42501'; end if;
  select * into m from public.meetings where id=p_meeting_id for update;
  if m.confirmed_at is null or m.scheduled_at is null or m.scheduled_at>now() or m.cancelled_at is not null then
    raise exception 'meeting_not_yet_eligible' using errcode='PT409';
  end if;
  if p_met is null or p_result is null or p_result not in ('again','friend','no','undecided','noshow') or
     p_met<>(p_result<>'noshow') or char_length(coalesce(p_body,''))>2000 then
    raise exception 'invalid feedback' using errcode='22023';
  end if;
  p_body:=nullif(btrim(p_body),'');
  select * into f from public.feedbacks where meeting_id=m.id and author_id=auth.uid() for update;
  if found then
    if f.met is distinct from p_met or f.result is distinct from p_result or
       coalesce(f.body,'') is distinct from coalesce(p_body,'') then
      raise exception 'feedback already submitted' using errcode='PT409';
    end if;
  else
    insert into public.feedbacks(meeting_id,author_id,met,result,body)
      values(m.id,auth.uid(),p_met,p_result,nullif(btrim(p_body),'')) returning * into f;
  end if;
  if p_met then
    if not coalesce(auth.uid()=any(m.completed_by),false) then perform public.mark_met(m.id); end if;
  else perform public.report_no_show(m.id); end if;
  return f.id;
end $$;

create function public.submit_date_review(p_meeting_id uuid,p_met boolean,p_result text,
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
  -- Without a common window the manager offers a tentative evening. Both must confirm.
  next_time:=coalesce(next_time,(((now() at time zone 'Asia/Seoul')::date+3)+time '19:00') at time zone 'Asia/Seoul');
  insert into second_dates(meeting_id,proposed_at,place)
  values(m.id,next_time,nullif(left(btrim(m.place_name),120),''))
  on conflict do nothing;
  if found then perform public.notify_second_date(m.id,'second-date:opened'); end if;
  return receipt;
end $$;

create function public.my_second_date(p_meeting_id uuid)
returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
  select jsonb_build_object('proposedAt',d.proposed_at,'place',d.place,'revision',d.revision,
    'mine',case when auth.uid()=i.male_id then d.male_ok else d.female_ok end,
    'confirmed',d.confirmed_at is not null,'closed',d.closed_at is not null)
  from second_dates d join meetings m on m.id=d.meeting_id join intros i on i.id=m.intro_id
  where d.meeting_id=p_meeting_id and auth.uid() in(i.male_id,i.female_id)
    and public.second_date_pair_available(m.id)
$$;

create function public.respond_second_date(p_meeting_id uuid,p_revision integer,p_action text,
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
    if d.proposed_at<=now() or d.place is null then raise exception 'new proposal needed' using errcode='PT409'; end if;
    update second_dates set male_ok=male_ok or male,female_ok=female_ok or not male,
      confirmed_at=case when (male_ok or male) and (female_ok or not male) then now() end
      where meeting_id=p_meeting_id returning * into d;
    if d.confirmed_at is not null then event_name:='confirmed'; end if;
  else raise exception 'invalid action' using errcode='22023';
  end if;
  if event_name is not null then perform public.notify_second_date(p_meeting_id,'second-date:'||event_name||':'||p_revision); end if;
end $$;

revoke all on function public.submit_date_review(uuid,boolean,text,boolean,text,text,text),
  public.my_second_date(uuid), public.respond_second_date(uuid,integer,text,timestamptz,text) from public,anon;
grant execute on function public.submit_date_review(uuid,boolean,text,boolean,text,text,text),
  public.my_second_date(uuid), public.respond_second_date(uuid,integer,text,timestamptz,text) to authenticated;

-- Use the first-meeting scheduler's member locks for conflicts in both directions.
create function public.guard_second_date_slot()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare pair_ids uuid[]; slot timestamptz; source_meeting uuid;
begin
  if tg_table_name='second_dates' then
    if new.confirmed_at is null or new.closed_at is not null then return new; end if;
    slot:=new.proposed_at; source_meeting:=new.meeting_id;
    select array[i.male_id,i.female_id] into pair_ids from meetings m join intros i on i.id=m.intro_id where m.id=source_meeting;
  else
    if new.confirmed_at is null or new.completed_at is not null or new.cancelled_at is not null then return new; end if;
    slot:=new.scheduled_at; source_meeting:=new.id;
    select array[i.male_id,i.female_id] into pair_ids from intros i where i.id=new.intro_id;
  end if;
  perform 1 from profiles where id=any(pair_ids) order by id for update;
  if exists(select 1 from second_dates d join meetings m on m.id=d.meeting_id join intros i on i.id=m.intro_id
      where d.meeting_id<>source_meeting and d.confirmed_at is not null and d.closed_at is null and d.proposed_at=slot
      and (i.male_id=any(pair_ids) or i.female_id=any(pair_ids)))
    or (tg_table_name='second_dates' and exists(select 1 from meetings m join intros i on i.id=m.intro_id
      where m.id<>source_meeting and m.confirmed_at is not null and m.cancelled_at is null and m.completed_at is null
      and m.scheduled_at=slot and (i.male_id=any(pair_ids) or i.female_id=any(pair_ids)))) then
    raise exception 'time unavailable' using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function public.guard_second_date_slot() from public,anon,authenticated;
create trigger guard_second_date_slot before update of confirmed_at on public.second_dates
  for each row when (new.confirmed_at is not null and old.confirmed_at is null)
  execute function public.guard_second_date_slot();
create trigger guard_second_date_slot before insert or update of confirmed_at,scheduled_at on public.meetings
  for each row execute function public.guard_second_date_slot();
