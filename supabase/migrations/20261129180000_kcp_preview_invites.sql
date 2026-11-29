-- A random invitation admits one independent browser session. Only the digest
-- is stored. A cascade removes the spent invitation when that session expires.
create table public.kcp_preview_invites (
  invite_hash text primary key check (invite_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  session_id uuid unique references public.signup_sessions(id) on delete cascade
);
alter table public.kcp_preview_invites enable row level security;
revoke all on public.kcp_preview_invites from public, anon, authenticated;
grant select, insert, delete on public.kcp_preview_invites to service_role;

create function public.redeem_kcp_preview(p_invite_hash text, p_token text, p_policy_version text)
returns void language plpgsql security definer set search_path='' as $$
declare invite public.kcp_preview_invites; sid uuid; digest_hex text;
begin
  select * into invite from public.kcp_preview_invites where invite_hash=p_invite_hash for update;
  if not found then raise exception 'preview denied' using errcode='42501'; end if;
  digest_hex := encode(extensions.digest(p_token,'sha256'),'hex');
  if invite.session_id is not null then
    if exists(select 1 from public.signup_sessions where id=invite.session_id and token_hash=digest_hex
       and preview_only and claimed_at is null and expires_at>now()) then return; end if;
    raise exception 'preview denied' using errcode='42501';
  end if;
  if invite.expires_at<=now() then raise exception 'preview denied' using errcode='42501'; end if;
  perform public.begin_signup(p_token,p_policy_version);
  update public.signup_sessions set preview_only=true where token_hash=digest_hex returning id into strict sid;
  update public.kcp_preview_invites set session_id=sid where invite_hash=p_invite_hash;
end $$;
revoke all on function public.redeem_kcp_preview(text,text,text) from public,anon,authenticated;
grant execute on function public.redeem_kcp_preview(text,text,text) to service_role;

create function public.has_kcp_preview_session(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.kcp_preview_invites i join public.signup_sessions s on s.id=i.session_id
    where s.token_hash=encode(extensions.digest(p_token,'sha256'),'hex')
    and s.preview_only and s.expires_at>now() and s.claimed_at is null)
$$;
revoke all on function public.has_kcp_preview_session(text) from public,anon,authenticated;
grant execute on function public.has_kcp_preview_session(text) to service_role;
select cron.schedule('purge_unused_kcp_preview_invites','17 * * * *',
  $$delete from public.kcp_preview_invites where expires_at<=now() and session_id is null$$);
