-- The client only sends reviewed fields. Keep actor checks and domain RPCs in
-- one transaction, with the caller's grants and RLS. Never store chat text here.
create function public.haru_coordinate(p_owner uuid, p_action text, p_fields jsonb)
returns void language plpgsql security invoker set search_path = public,pg_temp as $$
declare
  m public.meetings;
  target uuid := (p_fields->>'target')::uuid;
  times timestamptz[];
  station text := nullif(btrim(p_fields->>'station'),'');
  place text := nullif(btrim(p_fields->>'place'),'');
  at_time timestamptz := (p_fields->>'at')::timestamptz;
  idx int := (p_fields->>'slot')::int;
  paid boolean := (p_fields->>'paid')::boolean;
  receipt jsonb;
begin
  if auth.uid() is null or p_owner is distinct from auth.uid()
     or (public.assistant_capabilities()->>'schedule')::boolean is not true then
    raise exception 'coordination unavailable' using errcode='42501';
  end if;
  if p_action in ('request','accept','counter','confirm') and
     (p_fields->>'policy') is distinct from 'true' then
    raise exception 'policy confirmation required' using errcode='22023';
  end if;
  if p_action in ('request','counter') then
    select array_agg(v::timestamptz order by v::timestamptz) into times
    from jsonb_array_elements_text(p_fields->'slots') v;
    if coalesce(cardinality(times),0) not between 1 and 3 or
       (select count(distinct d) from unnest(times) d)<>cardinality(times) or
       exists (select from unnest(times) d where d<now()+interval '3 hours' or d>now()+interval '21 days'
        or extract(isodow from d at time zone 'Asia/Seoul') not between 1 and 5
        or (d at time zone 'Asia/Seoul')::time not in ('18:30','19:00','19:30','20:00')) then
      raise exception 'invalid slots' using errcode='22023';
    end if;
  end if;
  if p_action in ('accept','counter','decline','confirm','change','answer_change','review') then
    select * into m from public.meetings where id=target;
    if not found or m.cancelled_at is not null or
       (m.completed_at is not null and p_action<>'review') or
       (p_action in ('accept','decline','counter','confirm') and m.confirmed_at is not null) or
       (p_action in ('accept','decline','counter') and m.prefs_submitted_at is not null) then
      raise exception 'meeting changed' using errcode='PT409';
    end if;
  end if;
  case p_action
  when 'request' then
    if paid is null or paid is distinct from public.public_payment_mode() then
      raise exception 'payment mode changed' using errcode='PT409';
    end if;
    perform public.request_meeting_v2(target,times,null,place);
    if paid is distinct from public.public_payment_mode() then
      raise exception 'payment mode changed' using errcode='PT409';
    end if;
  when 'accept' then
    if idx is null or at_time is null or m.proposed_slots[idx+1] is distinct from at_time or
      m.proposed_place_name is distinct from place then
      raise exception 'offer changed' using errcode='PT409';
    end if;
    perform public.accept_meeting_slot_v2(target,idx);
  when 'counter' then
    if station is null or length(station)>30 then raise exception 'missing station' using errcode='22023'; end if;
    perform public.submit_meeting_prefs_v2(target,jsonb_build_object(
      'dates',times,'stations',jsonb_build_array(station),'anywhere',false));
  when 'confirm' then
    if not exists(select from public.intros i where i.id=m.intro_id and i.male_id=auth.uid() and i.closed_at is null)
       or m.prefs_submitted_at is null or at_time is null or at_time<=now()
       or not exists(select from jsonb_array_elements_text(m.prefs->'dates') d where d::timestamptz=at_time)
       or place is null or length(place)>60 or not (coalesce(m.prefs->'stations','[]'::jsonb) ? station) is true
       or place is distinct from (station || case when right(station,1)='역' then ' 근처' else '역 근처' end) then
      raise exception 'counter changed' using errcode='PT409';
    end if;
    perform public.confirm_meeting_v2(target,at_time,place,'기타');
  when 'decline' then perform public.decline_meeting(target,null);
  when 'change' then
    receipt:=public.request_meeting_change(target,at_time,(p_fields->>'revision')::int,(p_fields->>'requestId')::uuid);
    if receipt->'change'->>'state' is distinct from 'pending' then raise exception 'change expired' using errcode='PT409'; end if;
  when 'answer_change' then
    if (public.my_meeting_change(target)->'change'->>'id') is distinct from (p_fields->>'changeId') then
      raise exception 'change replaced' using errcode='PT409';
    end if;
    perform public.respond_meeting_change((p_fields->>'changeId')::uuid,(p_fields->>'accept')::boolean);
  when 'availability' then
    perform public.save_my_meet_window(array(select d::smallint from jsonb_array_elements_text(p_fields->'weekdays') d),p_fields->>'time');
  when 'like','skip' then
    if (public.next_candidate_with_evidence()->>'id')::uuid is distinct from target then
      raise exception 'candidate changed' using errcode='PT409';
    end if;
    if p_action='like' then
      insert into public.affinities(from_id,to_id,verdict) values(auth.uid(),target,'like');
    else
      insert into public.affinities(from_id,to_id,verdict) values(auth.uid(),target,'pass');
    end if;
  when 'pass' then perform public.pass_intro(target);
  when 'pause' then perform public.set_paused((p_fields->>'paused')::boolean);
  when 'priority' then perform public.save_intro_priority(p_owner,p_fields->>'choice');
  when 'second_propose','second_accept' then
    if p_action='second_propose' and (at_time is null or at_time<now()+interval '3 hours'
      or at_time>now()+interval '21 days' or place is null) then
      raise exception 'invalid proposal' using errcode='22023';
    end if;
    perform public.respond_second_date(target,(p_fields->>'revision')::int,
      case p_action when 'second_propose' then 'propose' else 'accept' end,at_time,place);
  when 'review' then
    perform public.submit_date_review(target,true,p_fields->>'result',(p_fields->>'again')::boolean,
      p_fields->>'fit',p_fields->>'choice',null);
  else raise exception 'unsupported action' using errcode='22023';
  end case;
end $$;
revoke all on function public.haru_coordinate(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.haru_coordinate(uuid,text,jsonb) to authenticated;
notify pgrst,'reload schema';
