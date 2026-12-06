-- The archive belongs to the member. Only the projection used for model input
-- changes when a preference is withdrawn. NULL means use the original field;
-- an empty override means omit it. Never store a second copy of the retired preference.
alter table public.assistant_turns
  add column context_question text,
  add column context_answer text,
  add column used_memories uuid[],
  add column used_questions uuid[],
  add column used_answers uuid[];

create view public.assistant_reusable_turns with (security_invoker=true) as
select id,owner_id,session_id,state,kind,expires_at,created_at,
  coalesce(context_question,question) as question,
  case when context_answer='' then '이전 조언 생략' else coalesce(context_answer,answer) end as answer
from public.assistant_turns
where coalesce(context_question,question)<>'';
revoke all on public.assistant_reusable_turns from public,anon,authenticated,service_role;

create function public.assistant_comparable_text(value text) returns text
language sql immutable strict parallel safe set search_path=pg_catalog as $$
  select regexp_replace(lower(normalize(value,NFKC)),'[[:space:][:punct:]]+','','g')
$$;

-- Keep a distinctive phrase recognizable when a member changes a Korean
-- particle or the sentence ending ("조용한 카페를 선호해요" / "조용한 카페가 좋아요").
-- A shared generic word such as "만남" alone must never retire another topic.
create function public.assistant_memory_phrases(value text) returns text[]
language sql immutable strict parallel safe set search_path=pg_catalog as $$
  with tokens as (
    select ord,token,regexp_replace(token,'(에서는|으로는|에서|에게|에는|으로|은|는|을|를|가|이|와|과|도|에)$','') as stem
    from regexp_split_to_table(lower(normalize(value,NFKC)),'[[:space:][:punct:]]+') with ordinality t(token,ord)
  ), pairs as (
    select word,lead(word) over(order by ord) as next_word from (
      select ord,case when length(stem)>=2 then stem else token end as word from tokens
    ) normalized
  ) select coalesce(array_agg(distinct word||' '||next_word),'{}'::text[]) from pairs
    where length(word)>=2 and length(next_word)>=2 and
    not (array[word,next_word] && array['저는','나는','제가','우리','다음','처음','만남','소개팅','상대','함께','사람','자리','분위기','평소','정말','조금','시간','장소','싶어요','좋아요','선호해요','하고','있는','하는']);
$$;
revoke all on function public.assistant_memory_phrases(text) from public,anon,authenticated;

-- Drop a matching sentence, keeping unrelated sentences in a multi-topic message.
-- Match both a full quotation and individual sentences of a multi-sentence memory.
create function public.assistant_without_memory(value text, memory text) returns text
language plpgsql immutable strict set search_path=public,pg_temp as $$
declare cleaned text; matches boolean; old_key text:=assistant_comparable_text(memory);
begin
  if old_key='' then return case when strpos(value,memory)>0 then '' else value end; end if;
  with quotes as (
    select old_key as key
    union select assistant_comparable_text(x[1]) from regexp_matches(memory,'[^.!?。！？\n]+[.!?。！？]*','g') x
  ), parts as (
    select fragment[1] as part, ord, assistant_memory_phrases(fragment[1]) && assistant_memory_phrases(memory) or exists(
      select 1 from quotes where key<>'' and strpos(assistant_comparable_text(fragment[1]),key)>0
    ) as omit
    from regexp_matches(value,'[^.!?。！？\n]+[.!?。！？]*','g') with ordinality as f(fragment,ord)
  ) select coalesce(string_agg(btrim(part),' ' order by ord) filter(where not omit),''),bool_or(omit)
    into cleaned,matches from parts;
  if matches then return cleaned; end if;
  -- Also catch punctuation/line breaks inside a quotation.
  return case when strpos(assistant_comparable_text(value),old_key)>0 then '' else value end;
end $$;
revoke all on function public.assistant_comparable_text(text),public.assistant_without_memory(text,text)
  from public,anon,authenticated;

create function public.assistant_retire_memory(previous public.assistant_memories) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare first_source timestamptz := previous.approved_at;
  changed_questions uuid[]; changed_answers uuid[];
begin
  -- Sources may predate an explicit approval. Generated answers can paraphrase a
  -- source without sharing a single word, and later turns can consume that answer.
  with prior as materialized (
    select id,created_at,coalesce(context_question,question) as q,coalesce(context_answer,answer) as a
    from assistant_turns where owner_id=previous.owner_id and kind='conversation'
  ), cleaned as materialized (
    select prior.*,case when id=previous.source_id then ''
      else assistant_without_memory(q,previous.content) end as safe_q,
      assistant_without_memory(a,previous.content) as safe_a from prior
  ), changed as (
    update assistant_turns t set
      context_question=case when c.safe_q<>c.q then c.safe_q else t.context_question end,
      context_answer=case when c.safe_a<>c.a then c.safe_a else t.context_answer end
    from cleaned c where t.id=c.id and (c.safe_q<>c.q or c.safe_a<>c.a) returning t.id,t.created_at,
      c.safe_q is distinct from c.q as question_changed,c.safe_a is distinct from c.a as answer_changed
  )
  select least(first_source,min(created_at)),
    coalesce(array_agg(id) filter(where question_changed),'{}'),
    coalesce(array_agg(id) filter(where answer_changed),'{}')
    into first_source,changed_questions,changed_answers from changed;

  -- Propagate invalidation through verified answer dependencies. The older
  -- writer cannot distinguish independent generated answers from paraphrases.
  with recursive affected(id) as (
    select t.id from assistant_turns t where t.owner_id=previous.owner_id and t.kind='conversation' and (
      previous.id=any(t.used_memories) or t.used_questions && changed_questions
      or t.used_answers && changed_answers or (t.id=any(changed_questions) and t.used_memories is not null)
      or (t.used_memories is null and t.created_at>=first_source and exists(
        select 1 from ai_runs r where r.user_id=t.owner_id and r.request_id=t.id and r.feature='assistant_chat'
      )))
    union
    select t.id from assistant_turns t join affected a on a.id=any(t.used_answers)
      where t.owner_id=previous.owner_id and t.kind='conversation'
  ) update assistant_turns set context_answer='' where id in (select id from affected)
    and context_answer is distinct from '';
end $$;
revoke all on function public.assistant_retire_memory(public.assistant_memories) from public,anon,authenticated;

create or replace function public.fence_deleted_assistant_memory() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform 1 from assistant_preferences where owner_id=old.owner_id for update;
  perform assistant_retire_memory(old);
  update assistant_preferences set revision=revision+1 where owner_id=old.owner_id;
  update assistant_turns set state='failed' where owner_id=old.owner_id and state='pending';
  return old;
end $$;

create or replace function public.assistant_forget(p_scope text,p_memory_id uuid default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=public.assistant_require_owner();
begin
  if p_scope is null or p_scope not in ('history','memory','all') then raise exception 'invalid scope' using errcode='22023'; end if;
  perform 1 from assistant_preferences where owner_id=u for update;
  if p_scope='memory' then
    delete from assistant_memories where id=p_memory_id and owner_id=u;
    if not found then raise exception 'memory unavailable' using errcode='PT409'; end if;
    return my_assistant_state(); -- deletion trigger already fenced pending replies
  elsif p_scope='all' then delete from assistant_memories where owner_id=u;
  end if;
  delete from assistant_turns where owner_id=u;
  update assistant_preferences set revision=revision+1,session_id=gen_random_uuid() where owner_id=u;
  return my_assistant_state();
end $$;

create or replace function public.assistant_save_memory(p_id uuid,p_content text,p_version integer,p_source_id uuid default null,p_expected_revision bigint default null) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare u uuid:=public.assistant_require_owner(); p assistant_preferences; previous assistant_memories;
begin
  select * into p from assistant_preferences where owner_id=u for update;
  if p.revision is distinct from p_expected_revision or p_expected_revision is null then
    raise exception 'context changed' using errcode='PT409'; end if;
  if p.consented_at is null or not (select assistant_memory_enabled from app_settings where id) then
    raise exception 'memory disabled or no consent' using errcode='PT403'; end if;
  if p_content is null or length(btrim(p_content)) not between 2 and 240 then raise exception 'invalid memory' using errcode='22023'; end if;
  if p_source_id is not null and not exists(select 1 from assistant_turns where id=p_source_id
    and owner_id=u and session_id=p.session_id and coalesce(context_question,question)=btrim(p_content) and expires_at>now()) then
    raise exception 'source unavailable' using errcode='PT409'; end if;
  if p_id is null then
    if (select count(*) from assistant_memories where owner_id=u and expires_at>now())>=10 then raise exception 'memory limit' using errcode='PT429'; end if;
    insert into assistant_memories(owner_id,content,source_kind,source_id)
      values(u,btrim(p_content),case when p_source_id is null then 'manual' else 'conversation' end,p_source_id);
  else
    select * into previous from assistant_memories where id=p_id and owner_id=u and version=p_version for update;
    if not found then raise exception 'memory changed' using errcode='PT409'; end if;
    if previous.content=btrim(p_content) then return my_assistant_state(); end if;
    perform assistant_retire_memory(previous);
    update assistant_memories set content=btrim(p_content),version=version+1,approved_at=now(),
      expires_at=now()+interval '90 days',source_kind='manual',source_id=null
      where id=p_id and owner_id=u and version=p_version;

  end if;
  update assistant_preferences set revision=revision+1 where owner_id=u;
  update assistant_turns set state='failed' where owner_id=u and state='pending';
  return my_assistant_state();
end $$;

create or replace function public.assistant_turn_context(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare u uuid:=public.assistant_require_owner(); t assistant_turns; p assistant_preferences;
begin
  select * into t from assistant_turns where id=p_id and owner_id=u;
  select * into p from assistant_preferences where owner_id=u;
  if t.id is null or t.state<>'pending' or t.created_at<now()-interval '2 minutes' or t.expires_at<=now()
    or p.consented_at is null or p.policy_version is distinct from 'manager-continuity-v2' or p.revision<>t.privacy_revision or t.session_id is distinct from p.session_id
    or not (select assistant_chat_enabled from app_settings where id) then
    raise exception 'context unavailable' using errcode='PT409'; end if;
  return jsonb_build_object('revision',p.revision,'session_id',p.session_id,'question',t.question,
    'owner_profile',(select jsonb_build_object(
      'age',extract(year from age(pr.birth))::int,'job',pr.job,
      'introduction_area',pr.hub_id,'mbti',pr.mbti,'headline',pr.headline,
      'intro',pr.intro,'profile_story',pr.profile_story,'profile_public_signals',pr.profile_public_signals)
      from profiles pr where pr.id=u),
    'related_history',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at,r.id) from (
      select old.id,old.question,old.created_at from assistant_reusable_turns old
      where old.owner_id=u and old.session_id=p.session_id and old.state='complete'
        and old.kind='conversation' and old.expires_at>now() and (old.created_at,old.id)<(t.created_at,t.id)
        and old.id not in (select recent.id from assistant_reusable_turns recent where recent.owner_id=u
          and recent.session_id=p.session_id and recent.state='complete' and recent.kind='conversation'
          and recent.expires_at>now() and (recent.created_at,recent.id)<(t.created_at,t.id)
          order by recent.created_at desc,recent.id desc limit 6)
        and exists(select 1 from (select word from regexp_split_to_table(t.question,'[^가-힣a-zA-Z0-9]+') word
          where length(word)>=2 order by length(word) desc,word limit 8) terms
          where strpos(lower(old.question),lower(terms.word))>0)
      order by old.created_at desc,old.id desc limit 4
    ) r),'[]'::jsonb),
    'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.created_at,h.id) from
      (select id,question,answer,created_at from assistant_reusable_turns where owner_id=u and session_id=p.session_id and state='complete'
        and kind='conversation' and expires_at>now() and (created_at,id)<(t.created_at,t.id)
        order by created_at desc,id desc limit 6) h),'[]'::jsonb),
    'memories',case when (select assistant_memory_enabled from app_settings where id) then
      coalesce((select jsonb_agg(content order by approved_at,id) from assistant_memories where owner_id=u and expires_at>now()),'[]'::jsonb) else '[]'::jsonb end,
    'memory_source_ids',case when (select assistant_memory_enabled from app_settings where id) then
      coalesce((select jsonb_agg(id order by approved_at,id) from assistant_memories where owner_id=u and expires_at>now()),'[]'::jsonb) else '[]'::jsonb end);
end $$;

-- The existing writer owns consent, session, revision and pending-turn checks.
-- Persist the verified source IDs in the same transaction as that answer.
create function public.assistant_finish_referenced_turn(p_owner uuid,p_id uuid,p_revision bigint,p_answer text,
  p_memories uuid[],p_questions uuid[],p_answers uuid[]) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if p_answer is null or p_memories is null or p_questions is null or p_answers is null or
     cardinality(p_memories)>10 or cardinality(p_questions)>10 or cardinality(p_answers)>6 then return false; end if;
  if not assistant_finish_turn(p_owner,p_id,p_revision,p_answer) then return false; end if;
  update assistant_turns set used_memories=p_memories,used_questions=p_questions,used_answers=p_answers where id=p_id and owner_id=p_owner;
  return true;
end $$;
revoke all on function public.assistant_finish_referenced_turn(uuid,uuid,bigint,text,uuid[],uuid[],uuid[]) from public,anon,authenticated;
grant execute on function public.assistant_finish_referenced_turn(uuid,uuid,bigint,text,uuid[],uuid[],uuid[]) to service_role;

notify pgrst, 'reload schema';
