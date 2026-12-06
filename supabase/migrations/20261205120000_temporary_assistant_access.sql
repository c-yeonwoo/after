-- Gate temporary consultation without reading or persisting anyone's conversation.
create function public.assistant_temporary_revision() returns bigint
language sql stable security definer set search_path = public, pg_temp as $$
  select p.revision from public.assistant_preferences p
  where p.owner_id = public.assistant_require_owner()
    and p.consented_at is not null and p.policy_version = 'manager-continuity-v2'
    and exists (select 1 from public.app_settings where id and assistant_chat_enabled);
$$;
revoke all on function public.assistant_temporary_revision() from public, anon;
grant execute on function public.assistant_temporary_revision() to authenticated;
