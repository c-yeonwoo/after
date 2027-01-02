-- 소개 전달 규칙 세 가지와, 지난 약속의 소개를 닫는 작업의 결함 하나.
--
-- 1) 같은 여성을 두 남성에게 동시에 보내지 않는다.
--    자동 추천은 이미 막고 있었지만 운영자가 짠 큐는 막지 않았다. 저장할 때만 막으면
--    대기 카드가 나중에 나가는 순간을 놓치므로, 카드를 보내는 한 곳(promote_intro_queue)에서
--    막는다. 큐에는 담을 수 있고, 앞 소개가 끝나면 5분마다 도는 작업이 이어서 보낸다.
-- 2) 3주 동안 열지 않아 사라진 카드를 여성에게 알리고, 운영자 화면에 되돌아온 호감으로 표시한다.
-- 3) 카드를 보낸 순간의 점수와 이유 종류를 남긴다. 나중에 점수가 결과와 맞았는지 볼 근거다.

-- ═══════════════════ 1) 동시에 보내지 않기 ═══════════════════

-- 열기만 하고 아무 답이 없는 소개는 끝나는 시각이 없다. 그 여성이 영영 묶이지 않게
-- 카드의 유효 기간과 같은 3주까지만 진행 중으로 본다. 요청이나 약속이 살아 있으면 계속 본다.
-- 약속 날이 지나면 소개가 닫힌다(release_past_meeting_introductions). 그 뒤에 아무도 만났다고
-- 적지 않아도 다음 소개는 갈 수 있어야 하므로 닫힌 소개의 약속은 세지 않는다.
create function public.woman_in_another_intro(p_male uuid, p_female uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
  select exists(select 1 from intro_queue q
      where q.female_id=p_female and q.male_id<>p_male
        and q.opened_at is null and q.delivered_at is not null and q.expires_at>now()
        -- 지역이 안 겹치게 됐거나 제외한 쌍의 카드는 열 수 없으니 그 여성을 묶지 않는다.
        and public.meeting_areas_overlap(q.male_id,q.female_id)
        and not after_matching.skip_pair(q.male_id,q.female_id))
    or exists(select 1 from intros i
      where i.female_id=p_female and i.male_id<>p_male
        and i.closed_at is null and i.opened_at>now()-interval '3 weeks')
    or exists(select 1 from meetings m join intros i on i.id=m.intro_id
      where i.female_id=p_female and i.male_id<>p_male
        and i.closed_at is null and m.completed_at is null and m.cancelled_at is null)
$$;
revoke all on function public.woman_in_another_intro(uuid,uuid) from public,anon,authenticated;

-- 지금 한 장을 받을 수 있는 남성인지. 이미 받은 카드나 진행 중인 소개가 있으면 아니다.
create function public.man_can_receive_intro(p_male uuid) returns boolean
language sql stable set search_path=public,pg_temp as $$
  select not (public.member_meeting_hold(p_male)
     or exists (select 1 from profiles where id = p_male and paused_at is not null)
     or exists (select 1 from intros where male_id = p_male and closed_at is null)
     or exists (select 1 from intro_queue q
                 where q.male_id = p_male and q.opened_at is null and q.delivered_at is not null
                   and public.meeting_areas_overlap(q.male_id,q.female_id)
                   and not after_matching.blocked(q.male_id,q.female_id)
                   and exists (select 1 from eligible_profiles e
                                where e.id = q.female_id and e.gender = 'female')))
$$;
revoke all on function public.man_can_receive_intro(uuid) from public,anon,authenticated;

create or replace function public.promote_intro_queue(p_male uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_card record;
begin
  if not public.man_can_receive_intro(p_male) then return 0; end if;
  -- 같은 남성에게 보내는 작업이 겹치면 하나만 보낸다. 그러지 않으면 늦은 쪽이 앞 카드를
  -- 건너뛰고 다음 카드까지 보낸다. 잠근 뒤에 다시 봐야 방금 끝난 작업이 보낸 카드가 보인다.
  if not pg_try_advisory_xact_lock(hashtextextended('intro-man:'||p_male,0)) then return 0; end if;
  if not public.man_can_receive_intro(p_male) then return 0; end if;

  for v_card in
    select q.id, q.female_id from intro_queue q
     where q.male_id = p_male and q.opened_at is null and q.delivered_at is null
       and public.meeting_areas_overlap(q.male_id,q.female_id)
       and not after_matching.blocked(q.male_id,q.female_id)
       and exists (select 1 from eligible_profiles e
                    where e.id = q.female_id and e.gender = 'female')
     order by q.position, q.created_at
  loop
    -- 두 남성의 큐가 같은 순간에 나가도 한쪽만 통과한다. 못 잡으면 기다리지 않고 다음 카드를 본다.
    continue when not pg_try_advisory_xact_lock(hashtextextended('intro-woman:'||v_card.female_id,0));
    continue when public.woman_in_another_intro(p_male, v_card.female_id);
    update intro_queue
       set delivered_at = now(), expires_at = now() + interval '3 weeks'
     where id = v_card.id and delivered_at is null;
    if found then return 1; end if;
  end loop;
  return 0;
end $$;

-- 약속 날이 지난 소개를 닫으면서 결과를 적지 않아 제약(closed_at 과 outcome 은 함께 있다)에 걸렸다.
-- 그러면 이 작업이 5분마다 통째로 실패해 모든 남성의 다음 카드가 멈춘다. 두 사람 중 누구도
-- 「만났어요」를 누르지 않은 첫 약속에서 일어난다. 티켓을 쓰고 확정까지 간 소개이므로 결과는
-- ticket_used 로 적고, 실제로 만났는지(completed_at)는 지어내지 않는다.
create or replace function public.release_past_meeting_introductions() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare n integer; u uuid;
begin
 update public.intros i set closed_at=now(),outcome='ticket_used'
 where i.closed_at is null and exists(select 1 from public.meetings m where m.intro_id=i.id
 and m.confirmed_at is not null and m.cancelled_at is null
 and (m.scheduled_at at time zone 'Asia/Seoul')::date<(now() at time zone 'Asia/Seoul')::date)
 and not exists(select 1 from public.no_show_reports r join public.meetings m on m.id=r.meeting_id
 where m.intro_id=i.id and r.state='pending');
 get diagnostics n=row_count;
 for u in select distinct male_id from public.intro_queue where opened_at is null and delivered_at is null order by male_id limit 500 loop
   perform public.promote_intro_queue(u);
 end loop;
 return n;
end $$;

-- ═══════════════════ 2) 열지 않은 소개 ═══════════════════

create or replace function public.expire_intro_queue() returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_count integer := 0; v_gone integer; r record;
begin
  for r in
    select distinct male_id from intro_queue
     where opened_at is null and delivered_at is not null and expires_at <= now()
  loop
    with gone as (
      delete from intro_queue
       where male_id = r.male_id
         and opened_at is null and delivered_at is not null and expires_at <= now()
      returning id, female_id, curated_by
    ),
    logged as (
      insert into events (user_id, name, props)
      select r.male_id, 'intro_queue_expired',
             jsonb_build_object('female_id', female_id, 'curated_by', curated_by)
        from gone
      returning 1
    ),
    -- 그사이 차단·탈퇴·정지한 쌍은 상대를 다시 떠올리게 하지 않는다.
    told as (
      insert into notifications (user_id, kind, event_id, payload)
      select g.female_id, 'intro_unopened', g.id, jsonb_build_object('counterpart_id', r.male_id)
        from gone g
        join profiles f on f.id = g.female_id and f.role = 'member' and f.account_state = 'active'
        join profiles m on m.id = r.male_id and m.account_state = 'active'
       where not after_matching.skip_pair(r.male_id, g.female_id)
      on conflict (user_id, kind, event_id) where event_id is not null do nothing
      returning 1
    )
    -- 지운 카드 수를 그대로 받는다. 이벤트는 카드마다 하나이므로 같은 수다.
    select count(*) into v_gone from logged;

    v_count := v_count + v_gone;

    perform promote_intro_queue(r.male_id);
  end loop;
  return v_count;
end $$;

-- 운영자 화면: 한 번 보냈다가 돌아온 호감, 앞 소개를 기다리는 카드를 구분해 보여 준다.
drop function public.admin_like_pool(uuid);
create function public.admin_like_pool(p_male uuid)
returns table(id uuid, name text, birth date, job text, photo_url text, photo_state photo_state,
  mbti text, smoking text, drinking text, religion text, hub_id text, headline text, intro text,
  interests text[], match_tags text[], topics text[], details jsonb, liked_at timestamptz,
  waiting_hours integer, unopened_at timestamptz, in_another_intro boolean)
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if not is_admin() then
    raise exception 'admin only' using errcode = '42501';
  end if;

  return query
  select p.id, p.name, p.birth, p.job, p.photo_url, p.photo_state,
         p.mbti, p.smoking, p.drinking, p.religion, p.hub_id,
         p.headline, p.intro, p.interests, p.match_tags, p.topics, p.details,
         a.created_at,
         round(extract(epoch from (now() - a.created_at)) / 3600)::integer,
         (select max(e.created_at) from events e
           where e.user_id = p_male and e.name = 'intro_queue_expired'
             and e.props->>'female_id' = a.from_id::text),
         public.woman_in_another_intro(p_male, a.from_id)
    from affinities a
    join eligible_profiles p on p.id = a.from_id
   where a.to_id = p_male
     and a.verdict = 'like'
     and public.meeting_areas_overlap(p_male,a.from_id)
     and p.gender = 'female'
     and not after_matching.skip_pair(p_male, a.from_id)
     and not exists (select 1 from intro_queue q
                      where q.male_id = p_male and q.female_id = a.from_id)
     and not exists (select 1 from intros i
                      where i.male_id = p_male and i.female_id = a.from_id)
   order by a.created_at;
end $$;
revoke all on function public.admin_like_pool(uuid) from public,anon;
grant execute on function public.admin_like_pool(uuid) to authenticated;

drop function public.admin_queue(uuid);
create function public.admin_queue(p_male uuid)
returns table(female_id uuid, queue_position integer, name text, photo_url text, photo_state photo_state,
  birth date, job text, mbti text, smoking text, drinking text, religion text, hub_id text,
  headline text, intro text, interests text[], match_tags text[], topics text[], details jsonb,
  delivered_at timestamptz, expires_at timestamptz, note text, curator_name text, reason text,
  in_another_intro boolean)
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
         (select r.reason from current_pair_reason(q.male_id,q.female_id) r),
         q.delivered_at is null and public.woman_in_another_intro(q.male_id, q.female_id)
    from intro_queue q
    join profiles p on p.id = q.female_id
    left join profiles c on c.id = q.curated_by
   where q.male_id = p_male and q.opened_at is null
   order by q.position, q.created_at;
end $$;
revoke all on function public.admin_queue(uuid) from public,anon;
grant execute on function public.admin_queue(uuid) to authenticated;

-- ═══════════════════ 3) 보낸 순간의 기록 ═══════════════════

-- 회원 글은 복사하지 않는다. 숫자와 종류만 남기고, 결과는 intros 와 맞춰 본다.
create table after_matching.delivery_records (
  queue_id uuid primary key,
  male_id uuid not null,
  female_id uuid not null,
  delivered_at timestamptz not null,
  automatic boolean not null,
  score integer,
  preference_dimensions integer,
  shared_interests integer,
  schedule_overlap integer,
  -- 그때 이 남성을 기다리던 다른 호감의 수와, 그중 점수가 더 높았던 수. 0 이면 점수 1순위였다.
  other_candidates integer not null,
  higher_scored integer not null,
  reason_origin text
);
create index on after_matching.delivery_records(male_id,female_id);
alter table after_matching.delivery_records enable row level security;
revoke all on after_matching.delivery_records from public,anon,authenticated;

create or replace function after_matching.record_delivery() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  insert into after_matching.issued values(new.male_id,new.female_id,new.curated_by is null)
    on conflict do nothing;
  -- 기록은 덤이다. 점수를 못 구했다고 소개가 안 나가면 안 된다.
  begin
    insert into after_matching.delivery_records
    select new.id,new.male_id,new.female_id,new.delivered_at,new.curated_by is null,
      c.points+after_matching.preference_bonus(new.male_id,new.female_id),
      c.dimensions,c.legacy_count,c.days,
      (select count(*) from public.curation_recommendations r
        where r.male_id=new.male_id and r.female_id<>new.female_id),
      (select count(*) from public.curation_recommendations r
        where r.male_id=new.male_id and r.female_id<>new.female_id
          and r.score+after_matching.preference_bonus(r.male_id,r.female_id)
              >c.points+after_matching.preference_bonus(new.male_id,new.female_id)),
      (select p.origin from public.current_pair_reason(new.male_id,new.female_id) p)
    from after_matching.compare(new.male_id,new.female_id) c
    on conflict do nothing;
  exception when others then raise warning 'delivery record failed: %', sqlstate;
  end;
  return new;
end $$;

create or replace function after_matching.erase_delivery() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
  delete from after_matching.issued where male_id=new.id or female_id=new.id;
  delete from after_matching.shadow_picks where male_id=new.id or female_id=new.id;
  delete from after_matching.delivery_records where male_id=new.id or female_id=new.id;
  return new;
end $$;
