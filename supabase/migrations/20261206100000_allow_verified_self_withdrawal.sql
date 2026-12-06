-- The withdrawal RPC clears birth explicitly. Earlier BEFORE triggers erase
-- the phone and its verification fields in the same profile update.
create or replace function public.protect_carrier_identity() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if old.account_state is distinct from 'withdrawn' and new.account_state = 'withdrawn'
     and old.id = auth.uid() and new.id = old.id
     and new.birth is null and new.phone is null and new.phone_verified_at is null
     and new.identity_verified_at is null and new.identity_verification_id is null then
    return new;
  end if;
  if old.identity_verified_at is not null and current_user <> 'service_role'
     and (new.birth is distinct from old.birth or new.phone is distinct from old.phone) then
    raise exception 'verified identity is immutable' using errcode = '42501';
  end if;
  return new;
end $$;
