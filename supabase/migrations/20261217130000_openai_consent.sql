-- Preserve prior receipts verbatim. A new processor needs a new, explicit choice.
alter table public.signup_sessions
  drop constraint signup_sessions_manager_policy_version_check,
  add constraint signup_sessions_manager_policy_version_check
    check (manager_policy_version is null or
      manager_policy_version in ('manager-continuity-v2','haru-openai-v3'));

-- Upgrade the version checks together (including in-flight turns and caches).
-- Recreate in place to retain each existing function's ACL and search_path.
do $migration$
declare f record;
begin
  for f in select p.oid, p.proname from pg_proc p
    where p.pronamespace='public'::regnamespace and p.prokind='f'
      and p.prosrc like '%manager-continuity-v2%'
  loop
    if f.proname !~ '^(fence_deleted_assistant_memory$|assistant_|my_assistant_|my_introduction_|begin_signup_|claim_signup_|signup_session_|record_manager_|read_member_|store_member_)' then
      raise exception 'unreviewed legacy consent check on %',f.proname;
    end if;
    execute replace(pg_get_functiondef(f.oid),'manager-continuity-v2','haru-openai-v3');
  end loop;
end $migration$;

-- Called only by the service after caller authorization. Never expose either
-- participant's preference or revision to the other person.
create function public.openai_pair_consent(p_left uuid,p_right uuid) returns text
language sql stable security definer set search_path=public,pg_temp as $$
  select string_agg(p.revision::text,':' order by p.owner_id)
  from public.assistant_preferences p
  join public.profiles u on u.id=p.owner_id and u.account_state='active'
  where p.owner_id in(p_left,p_right) and p.consented_at is not null
    and p.policy_version='haru-openai-v3'
  having count(*)=2;
$$;
revoke all on function public.openai_pair_consent(uuid,uuid) from public,anon,authenticated;
grant execute on function public.openai_pair_consent(uuid,uuid) to service_role;
