-- Match the version the member actually saw in the delete confirmation.
create function public.assistant_forget_memory(p_id uuid, p_version integer) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare owner uuid := public.assistant_require_owner();
begin
  perform 1 from assistant_preferences where owner_id = owner for update;
  if not exists(select 1 from assistant_memories
                where id = p_id and owner_id = owner and version = p_version) then
    raise exception 'memory changed' using errcode = 'PT409';
  end if;
  return public.assistant_forget('memory', p_id);
end $$;
revoke all on function public.assistant_forget_memory(uuid, integer) from public, anon;
grant execute on function public.assistant_forget_memory(uuid, integer) to authenticated;
