-- 회원에게 전할 소식.
--
-- 웹 회원은 앱 푸시를 받지 못한다. 첫 초대에서는 운영자가 초대한 대화방에서 직접
-- 전하므로, 앱에 생긴 알림 가운데 아직 읽지 않았고 지금도 유효한 것만 모아 보여 준다.
-- 함께, 확정된 약속이 취소돼도 상대에게 아무 알림이 없던 것과 사진 심사 결과 알림이
-- 없던 것을 채운다.

-- ═══════════════════ 확정된 약속의 취소 ═══════════════════

/*
  신고·차단·탈퇴·정지·운영자 취소·참석 미확인을 구분하지 않고 같은 말만 전한다.
  사유를 나누면 "신고한 사실은 상대에게 알려지지 않습니다"라는 약속이 깨진다.
  본인이 끊은 경우(auth.uid())와 이미 정지·탈퇴한 회원에게는 만들지 않는다.

  알림을 못 만들었다고 신고나 탈퇴가 되돌아가면 안 되므로 예외를 여기서 끝낸다.
*/
create function public.notify_confirmed_meeting_cancelled(p_meeting uuid, p_reason text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
  insert into public.notifications(user_id,kind,meeting_id)
  select p.id,
         (case when p_reason='checkin_no_response' then 'meeting_checkin_cancelled'
               else 'meeting_cancelled' end)::public.notification_kind,
         m.id
    from public.meetings m
    join public.intros i on i.id=m.intro_id
    join public.profiles p on p.id in (i.male_id,i.female_id) and p.account_state='active'
   where m.id=p_meeting and p.id is distinct from auth.uid()
  on conflict(user_id,kind,meeting_id,event_version) do nothing;
exception when others then
  raise warning 'notify_confirmed_meeting_cancelled failed: %', sqlstate;
end $$;
revoke all on function public.notify_confirmed_meeting_cancelled(uuid,text) from public,anon,authenticated;

-- ═══════════════════ 사진 심사 결과 ═══════════════════

create function public.notify_photo_reviewed() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.photo_reviewed_at is not null
     and new.photo_reviewed_at is distinct from old.photo_reviewed_at
     and new.photo_state is distinct from old.photo_state
     and new.photo_state in ('approved','rejected')
     and new.role='member' and new.account_state='active' then
    insert into public.notifications(user_id,kind)
    values (new.id,(case when new.photo_state='approved' then 'photo_approved'
                         else 'photo_rejected' end)::public.notification_kind);
  end if;
  return new;
exception when others then
  raise warning 'notify_photo_reviewed failed: %', sqlstate;
  return new;
end $$;
revoke all on function public.notify_photo_reviewed() from public,anon,authenticated;
create trigger notify_photo_reviewed after update of photo_state on public.profiles
  for each row execute function public.notify_photo_reviewed();

-- 앱 푸시 직전 재확인에 새 종류를 더한다. 나머지 판정은 그대로다.
create or replace function public.notification_push_still_relevant(p_id uuid,p_lease_token uuid)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $$
declare n public.notifications; m public.meetings;
begin
  if not public.notification_relevant_before_schedule_revision(p_id,p_lease_token) then return false; end if;
  select * into n from public.notifications where id=p_id;
  if n.kind::text in ('photo_approved','photo_rejected') then
    return exists(select 1 from public.profiles p where p.id=n.user_id
      and 'photo_'||p.photo_state::text=n.kind::text);
  end if;
  if n.meeting_id is null then return true; end if;
  select * into m from public.meetings where id=n.meeting_id;
  if n.schedule_revision<>m.schedule_revision then return false; end if;
  if n.kind='meeting_change_requested' then
    return m.cancelled_at is null and exists(select 1 from public.meeting_change_requests c
      where 'change:'||c.id=n.event_version and c.state='pending' and c.expires_at>now());
  end if;
  if n.kind='meeting_changed' then
    return m.cancelled_at is null and m.completed_at is null and m.scheduled_at>now();
  end if;
  if n.kind='meeting_cancelled' then
    return m.cancelled_at is not null and m.scheduled_at>now();
  end if;
  return true;
end $$;
revoke all on function public.notification_push_still_relevant(uuid,uuid) from public,anon,authenticated;
grant execute on function public.notification_push_still_relevant(uuid,uuid) to service_role;

-- ═══════════════════ 전할 소식 ═══════════════════

-- 운영자가 대화방에서 전했다는 표시. 회원이 앱에서 읽으면 목록에서 저절로 빠진다.
create table public.member_news_deliveries (
  notification_id uuid primary key references public.notifications(id) on delete cascade,
  delivered_by uuid references public.profiles(id) on delete set null,
  delivered_at timestamptz not null default now()
);
alter table public.member_news_deliveries enable row level security;
revoke all on public.member_news_deliveries from public,anon,authenticated;

/*
  지금 전해도 맞는 소식만 고른다. 이미 답한 요청이나 지난 약속을 전하면 안 된다.
  푸시용 판정(notification_push_still_relevant)은 발송 임대가 있어야 해서 쓸 수 없다.
  due_at 은 회원이 놓치면 손해가 나는 시각이다. 없으면 급하지 않다.
*/
create function public.member_news_items()
returns table(id uuid,user_id uuid,kind public.notification_kind,meeting_id uuid,
              created_at timestamptz,due_at timestamptz,counterpart_id uuid,request_used_at timestamptz)
language sql stable security definer set search_path=public,pg_temp as $$
  select n.id,n.user_id,n.kind,n.meeting_id,n.created_at,
    case
      when n.kind::text in ('meeting_requested','meeting_request_reminder') then t.used_at+interval '24 hours'
      when n.kind::text='no_show_response_required' then r.confirm_by
      when n.kind::text in ('meeting_checkin_reminder','meeting_checkin_final') then m.scheduled_at-interval '2 hours'
      when n.kind::text='meeting_change_requested' then c.expires_at
      when n.kind::text='intro_delivered' then q.expires_at
      when n.kind::text in ('meeting_confirmed','meeting_changed','meeting_cancelled','meeting_checkin_cancelled')
        then m.scheduled_at
    end,
    coalesce(nullif(n.payload->>'counterpart_id','')::uuid,
      case when i.male_id=n.user_id then i.female_id else i.male_id end),
    case when n.kind::text in ('meeting_requested','meeting_request_reminder') then t.used_at end
  from public.notifications n
  join public.profiles p on p.id=n.user_id and p.role='member' and p.account_state='active'
  left join public.meetings m on m.id=n.meeting_id
  left join public.intros i on i.id=m.intro_id
  left join public.tickets t on t.id=m.ticket_id
  left join public.no_show_reports r on n.kind::text='no_show_response_required' and r.id=n.event_id
  left join public.intro_queue q on n.kind::text='intro_delivered' and q.id=n.event_id
  left join public.meeting_change_requests c
    on n.kind::text='meeting_change_requested' and 'change:'||c.id=n.event_version
  where n.read_at is null
    and n.dispatch_state<>'submitted'
    and n.last_error is distinct from 'schedule_superseded'
    and n.created_at>now()-interval '7 days'
    and (m.id is null or n.schedule_revision=m.schedule_revision)
    and not exists(select 1 from public.member_news_deliveries d where d.notification_id=n.id)
    and n.user_id not in (select after_matching.review_accounts())
    and case n.kind::text
      when 'intro_delivered' then q.opened_at is null and q.expires_at>now()
      when 'candidates_refilled' then n.created_at>now()-interval '3 days'
        and not exists(select 1 from public.affinities a where a.from_id=n.user_id and a.to_id=n.event_id)
      when 'no_show_response_required' then r.state='pending' and r.responded_at is null and r.confirm_by>now()
      when 'meeting_requested' then m.cancelled_at is null and m.confirmed_at is null
        and m.prefs_submitted_at is null and t.used_at+interval '24 hours'>now()
      when 'meeting_request_reminder' then m.cancelled_at is null and m.confirmed_at is null
        and m.prefs_submitted_at is null and t.used_at+interval '24 hours'>now()
      when 'prefs_submitted' then m.cancelled_at is null and m.confirmed_at is null
      when 'meeting_confirmed' then m.cancelled_at is null and m.completed_at is null and m.scheduled_at>now()
      when 'meeting_released' then n.created_at>now()-interval '3 days'
      when 'meeting_checkin_reminder' then m.cancelled_at is null and m.completed_at is null
        and m.scheduled_at>now()+interval '4 hours' and not public.meeting_manually_confirmed(m.id)
        and (case when i.male_id=n.user_id then m.male_attendance_at else m.female_attendance_at end) is null
      when 'meeting_checkin_final' then m.cancelled_at is null and m.completed_at is null
        and m.scheduled_at>now()+interval '2 hours' and not public.meeting_manually_confirmed(m.id)
        and (case when i.male_id=n.user_id then m.male_attendance_at else m.female_attendance_at end) is null
      when 'meeting_cancelled' then greatest(m.scheduled_at,n.created_at+interval '1 day')>now()
      when 'meeting_checkin_cancelled' then greatest(m.scheduled_at,n.created_at+interval '1 day')>now()
      when 'meeting_change_requested' then m.cancelled_at is null and c.state='pending' and c.expires_at>now()
      when 'meeting_changed' then m.cancelled_at is null and m.completed_at is null and m.scheduled_at>now()
      when 'second_date_update' then n.created_at>now()-interval '3 days'
      when 'feedback_due' then n.created_at>now()-interval '3 days' and p.feedback_emails
        and m.cancelled_at is null
        and not exists(select 1 from public.feedbacks f where f.meeting_id=m.id and f.author_id=n.user_id)
        and not exists(select 1 from public.no_show_reports x where x.meeting_id=m.id and x.state='pending')
      when 'photo_approved' then p.photo_state='approved' and n.created_at>=p.photo_reviewed_at
      when 'photo_rejected' then p.photo_state='rejected' and n.created_at>=p.photo_reviewed_at
      -- 후기 재촉(feedback_followup)과 앱 안 대화 팁은 운영자가 따로 전할 일이 아니다.
      else false end
$$;
revoke all on function public.member_news_items() from public,anon,authenticated;

create function public.admin_member_news() returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  return jsonb_build_object('as_of',now(),'items',coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',x.id,'user_id',x.user_id,'user_name',u.name,'kind',x.kind,'meeting_id',x.meeting_id,
      'created_at',x.created_at,'due_at',x.due_at,'counterpart_name',o.name,
      'request_used_at',x.request_used_at) order by x.due_at nulls last,x.created_at,x.id)
    from public.member_news_items() x
    join public.profiles u on u.id=x.user_id
    left join public.profiles o on o.id=x.counterpart_id),'[]'::jsonb));
end $$;
revoke all on function public.admin_member_news() from public,anon;
grant execute on function public.admin_member_news() to authenticated;

-- 잘못 누르면 되돌릴 수 있어야 한다. 표시를 지우면 유효한 소식은 목록에 다시 나온다.
create function public.admin_mark_member_news(p_id uuid,p_delivered boolean) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode='42501'; end if;
  if p_id is null or p_delivered is null then raise exception 'news required' using errcode='22023'; end if;
  if not p_delivered then
    delete from public.member_news_deliveries where notification_id=p_id;
    return;
  end if;
  if not exists(select 1 from public.notifications where id=p_id) then
    raise exception 'news not found' using errcode='P0002'; end if;
  insert into public.member_news_deliveries(notification_id,delivered_by) values(p_id,auth.uid())
    on conflict(notification_id) do nothing;
end $$;
revoke all on function public.admin_mark_member_news(uuid,boolean) from public,anon;
grant execute on function public.admin_mark_member_news(uuid,boolean) to authenticated;
