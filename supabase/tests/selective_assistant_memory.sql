begin;
select plan(27);
update app_settings set assistant_chat_enabled=true,assistant_memory_enabled=true;
insert into auth.users(id,instance_id,aud,role,email,encrypted_password,email_confirmed_at,created_at,updated_at)
values('aec60000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','selective-memory@verify.local','',now(),now(),now());
insert into profiles(id,gender,hub_id,company_email,name,onboarding_step)
values('aec60000-0000-4000-8000-000000000001','female','gangnam','selective-memory@verify.local','합성 회원',7);
select set_config('request.jwt.claim.sub','aec60000-0000-4000-8000-000000000001',true);
select assistant_manager_consent(true,'manager-continuity-v2');
select assistant_save_memory(null,'녹색 풍차',null,null,assistant_temporary_revision());
select assistant_save_memory(null,'바다 전시',null,null,assistant_temporary_revision());

-- Legacy archive, including an AI paraphrase created before the manual approval.
insert into assistant_turns(id,owner_id,privacy_revision,question,answer,state,created_at)
select ('aec60000-0000-4000-8111-'||lpad(n::text,12,'0'))::uuid,auth.uid(),assistant_temporary_revision(),q,a,'complete',now()-interval '1 hour'+n*interval '1 minute'
from (values
  (1,'하루를 어떻게 보내나요?','전시 이야기를 나눠 보세요.'),
  (2,'나들이는 녹색 풍차가 좋아요. 바다 전시도 좋아해요.','바람개비 근처를 찾아봐요.'),
  (3,'나들이는 어디로 갈까요?','연둣빛 날개가 있는 곳이 딱이겠네요.'),
  (4,'상점은 어디에 있나요?','상단에 상점이 있어요.')
) t(n,q,a);
insert into ai_runs(user_id,feature,prompt_version,model,status,request_id,source_hash)
select auth.uid(),'assistant_chat','qa','synthetic','success',id,repeat('a',64)
from assistant_turns where owner_id=auth.uid() and right(id::text,1) in ('1','3');
insert into assistant_turns(id,owner_id,privacy_revision,question,answer,state,created_at)
select gen_random_uuid(),auth.uid(),assistant_temporary_revision(),'최근 질문 '||n,'일반 안내','complete',now()-interval '10 minutes'+n*interval '1 second'
from generate_series(1,7) n;

-- Three post-approval model replies: one paraphrase, its follow-up, and an
-- independent answer. Record evidence through the writer used by the Edge.
do $$
declare m uuid := (select id from assistant_memories where owner_id=auth.uid() and content='녹색 풍차');
  rev bigint := assistant_temporary_revision();
  first_id uuid := 'aec60000-0000-4000-8333-000000000001';
  follow_id uuid := 'aec60000-0000-4000-8333-000000000002';
  independent_id uuid := 'aec60000-0000-4000-8333-000000000003';
begin
  perform assistant_begin_turn(first_id,'어디가 편할까요?',rev);
  if not assistant_finish_referenced_turn(auth.uid(),first_id,rev,'연둣빛 날개가 있는 곳에서 만나요.',array[m],'{}','{}') then raise exception 'first write'; end if;
  perform assistant_begin_turn(follow_id,'거기에서 어떤 질문을 해 볼까요?',rev);
  if not assistant_finish_referenced_turn(auth.uid(),follow_id,rev,'날개 아래서 풍경 이야기를 꺼내봐요.','{}','{}',array[first_id]) then raise exception 'follow-up write'; end if;
  perform assistant_begin_turn(independent_id,'전시회에서는 어떻게 인사할까요?',rev);
  if not assistant_finish_referenced_turn(auth.uid(),independent_id,rev,'인상 깊은 작품을 하나 골라 봐요.','{}','{}','{}') then raise exception 'independent write'; end if;
end $$;
create temp table before_memory_change as select session_id,assistant_history()->'turns' as turns,
 (select id from assistant_memories where owner_id=auth.uid() and content='녹색 풍차') as memory_id
from assistant_preferences where owner_id=auth.uid();
select assistant_save_memory(memory_id,'노란 돛단배',1,null,assistant_temporary_revision()) from before_memory_change;
select is(assistant_history()->'turns',(select turns from before_memory_change),'editing leaves the entire archive byte-for-byte intact');
select is(my_assistant_state()->>'session_id',(select session_id::text from before_memory_change),'the same conversation stays open');
select is((select question from assistant_reusable_turns where owner_id=auth.uid() and id='aec60000-0000-4000-8111-000000000002'),'바다 전시도 좋아해요.','independent sentence in the same question remains usable');
select is((select answer from assistant_reusable_turns where owner_id=auth.uid() and id='aec60000-0000-4000-8111-000000000003'),'이전 조언 생략','a provider paraphrase cannot reintroduce a retired source');
select is((select answer from assistant_reusable_turns where owner_id=auth.uid() and id='aec60000-0000-4000-8111-000000000001'),'전시 이야기를 나눠 보세요.','earlier independent generated advice remains usable');
select is((select answer from assistant_reusable_turns where owner_id=auth.uid() and id='aec60000-0000-4000-8111-000000000004'),'상단에 상점이 있어요.','independent service advice remains usable');
select is((select answer from assistant_reusable_turns where id='aec60000-0000-4000-8333-000000000001'),'이전 조언 생략','cited memory paraphrase is withheld');
select is((select answer from assistant_reusable_turns where id='aec60000-0000-4000-8333-000000000002'),'이전 조언 생략','transitively cited paraphrase is withheld');
select is((select answer from assistant_reusable_turns where id='aec60000-0000-4000-8333-000000000003'),'인상 깊은 작품을 하나 골라 봐요.','independent generated advice after approval remains reusable');
select is((select question from assistant_reusable_turns where id='aec60000-0000-4000-8333-000000000003'),'전시회에서는 어떻게 인사할까요?','independent question remains reusable');
select ok(not has_function_privilege('authenticated','public.assistant_finish_referenced_turn(uuid,uuid,bigint,text,uuid[],uuid[],uuid[])','execute'),'only the trusted writer can certify sources');
select assistant_begin_turn('aec60000-0000-4000-8222-000000000001','전시 나들이',assistant_temporary_revision());
create temporary table model_probe as select assistant_turn_context('aec60000-0000-4000-8222-000000000001') as data;
select ok((select data->'memories' ? '노란 돛단배' and data->'memories' ? '바다 전시' from model_probe),'only the new preference and unrelated memory are active');
select unalike((select data::text from model_probe),'%녹색 풍차%','related-history retrieval cannot bring the original question back');
select alike((select (data->'related_history')::text from model_probe),'%바다 전시%','older unrelated sentence is still searchable');
select assistant_forget_memory(memory_id,2) from before_memory_change;
select unalike((my_assistant_state()->'memories')::text,'%노란 돛단배%','deletion retires the corrected preference too');
select ok(exists(select 1 from assistant_memories where owner_id=auth.uid() and content='바다 전시'),'unrelated memory survives deletion');
select ok(not assistant_finish_turn(auth.uid(),'aec60000-0000-4000-8222-000000000001',assistant_temporary_revision()-1,'늦은 이전 답변'),'old in-flight result cannot be published');
select is((select question from assistant_turns where id='aec60000-0000-4000-8111-000000000002'),'나들이는 녹색 풍차가 좋아요. 바다 전시도 좋아해요.','original message remains readable after deletion');
select ok(not has_table_privilege('authenticated','public.assistant_reusable_turns','select'),'projection has no direct client access');
select ok(not has_function_privilege('authenticated','public.assistant_retire_memory(public.assistant_memories)','execute'),'members cannot rewrite another member projection');
select is(assistant_without_memory('ＮＩＧＨＴ－ＣＡＦＥ에 가요. 사진전도 좋아요.','night cafe'),'사진전도 좋아요.','normalization covers spacing, punctuation and full width');
select is(assistant_without_memory('조용한 카페가 편해요. 사진은 필름으로 찍어요.','조용한 카페를 선호해요'),'사진은 필름으로 찍어요.','retain independent sentence across particle and predicate differences');
select is(assistant_without_memory('첫 만남에는 사진전을 좋아해요.','첫 만남에는 조용한 카페를 선호해요'),'첫 만남에는 사진전을 좋아해요.','generic dating words do not suppress an unrelated topic');
select is((select jsonb_agg(turn order by ord) from jsonb_array_elements(assistant_history()->'turns') with ordinality t(turn,ord) where turn->>'state'='complete'),(select turns from before_memory_change),'deletion also leaves every complete archived turn unchanged');
select is((select answer from assistant_reusable_turns where id='aec60000-0000-4000-8333-000000000003'),'인상 깊은 작품을 하나 골라 봐요.','successive removal preserves unrelated generated advice');
select assistant_forget('history');
select is(jsonb_array_length(assistant_history()->'turns'),0,'explicit transcript reset still clears it');
select is(jsonb_array_length(my_assistant_state()->'memories'),1,'explicit history reset retains the other preference');
select * from finish();
rollback;
