-- A free letter must not silently spend a ticket if pricing changed since the home snapshot.
-- Keep the same queue, eligibility, beta issuance and idempotence rules as the profile screen.
create function public.open_intro_letter(p_owner uuid, p_use_ticket boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  paid boolean;
  opened public.intros;
begin
  if auth.uid() is null or auth.uid() is distinct from p_owner then
    raise exception 'account changed' using errcode='42501';
  end if;
  select payments_enabled into paid from public.app_settings where id for share;
  if paid is null or paid is distinct from p_use_ticket then
    raise exception 'refresh payment mode' using errcode='P0001';
  end if;
  opened := public.open_intro();
  return opened.female_id;
end;
$$;
revoke all on function public.open_intro_letter(uuid, boolean) from public, anon;
grant execute on function public.open_intro_letter(uuid, boolean) to authenticated;
