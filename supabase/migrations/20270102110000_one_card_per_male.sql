-- 남성에게는 소개를 한 번에 한 장만 보낸다. (2027-01-02 결정)
--
-- 지금까지는 큐의 앞 3장을 한꺼번에 보냈다. 열 수 있는 것은 한 장씩이었지만 나머지
-- 두 장의 3주 기한은 보낸 순간부터 흘렀다. 남성이 앞 소개의 약속을 진행하는 동안
-- 뒤 카드의 여성은 답을 모른 채 기다렸고, 「한 번에 한 사람씩」이라는 말과도 달랐다.
--
-- 바꾸는 규칙:
--   · 진행 중인 소개(열어서 아직 끝나지 않은 소개)가 있으면 새 카드를 보내지 않는다.
--   · 이미 보낸 뒤 아직 열지 않은 카드가 있으면 새 카드를 보내지 않는다.
--   · 둘 다 없을 때 큐의 맨 앞 한 장만 보낸다.
-- 앞 소개가 끝나면 다음 카드가 간다. 넘기기는 곧바로, 그 밖의 종료(거절·기한 만료·
-- 약속 종료)는 5분마다 도는 release_past_meeting_introductions 가 이어 준다.
-- 이미 두세 장을 받아 둔 남성의 카드는 그대로 둔다. 모두 없어질 때까지 새 카드만 안 간다.
create or replace function public.promote_intro_queue(p_male uuid) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_count integer;
begin
  if public.member_meeting_hold(p_male)
     or exists (select 1 from profiles where id = p_male and paused_at is not null)
     or exists (select 1 from intros where male_id = p_male and closed_at is null) then
    return 0;
  end if;

  with open_cards as (
    select q.id, q.delivered_at, q.position, q.created_at from intro_queue q
     where q.male_id = p_male and q.opened_at is null
       and public.meeting_areas_overlap(q.male_id,q.female_id)
       and not after_matching.blocked(q.male_id,q.female_id)
       and exists (select 1 from eligible_profiles e
                    where e.id = q.female_id and e.gender = 'female')
  ),
  next_card as (
    select c.id from open_cards c
     where c.delivered_at is null
       and not exists (select 1 from open_cards d where d.delivered_at is not null)
     order by c.position, c.created_at
     limit 1
  )
  update intro_queue q
     set delivered_at = now(),
         expires_at   = now() + interval '3 weeks'
    from next_card
   where q.id = next_card.id;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
