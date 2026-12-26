-- Supporting server-side protections for FABAMA member-name login.
-- This migration is intentionally ordered before secure_member_name_login.sql.
-- It creates no production data changes until explicitly applied.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.fabama_login_attempts (
  bucket_key text primary key,
  attempts integer not null default 0 check (attempts >= 0),
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz
);

alter table private.fabama_login_attempts enable row level security;
revoke all on private.fabama_login_attempts from public, anon, authenticated, service_role;

create or replace function public.fabama_limite_connexion(
  p_ip_key text,
  p_identity_key text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_bucket text;
  v_limit integer;
  v_row record;
  v_allowed boolean := true;
begin
  if p_ip_key is null or p_identity_key is null
     or length(p_ip_key) <> 64 or length(p_identity_key) <> 64 then
    return false;
  end if;

  foreach v_bucket in array array[p_ip_key, p_identity_key] loop
    v_limit := case when v_bucket = p_ip_key then 30 else 5 end;

    insert into private.fabama_login_attempts (
      bucket_key, attempts, window_started_at, blocked_until
    ) values (
      v_bucket, 1, now(), null
    )
    on conflict (bucket_key) do update
    set
      attempts = case
        when private.fabama_login_attempts.window_started_at <= now() - interval '15 minutes' then 1
        else private.fabama_login_attempts.attempts + 1
      end,
      window_started_at = case
        when private.fabama_login_attempts.window_started_at <= now() - interval '15 minutes' then now()
        else private.fabama_login_attempts.window_started_at
      end,
      blocked_until = case
        when private.fabama_login_attempts.window_started_at <= now() - interval '15 minutes' then null
        when private.fabama_login_attempts.attempts >= v_limit
          then coalesce(private.fabama_login_attempts.blocked_until, now() + interval '15 minutes')
        else private.fabama_login_attempts.blocked_until
      end
    returning attempts, blocked_until into v_row;

    if v_row.blocked_until is not null or v_row.attempts > v_limit then
      v_allowed := false;
    end if;
  end loop;

  -- Bound storage growth; keys contain only irreversible hashes, never raw identifiers.
  delete from private.fabama_login_attempts
  where window_started_at < now() - interval '1 day';

  return v_allowed;
end;
$function$;

revoke all on function public.fabama_limite_connexion(text, text) from public, anon, authenticated;
grant execute on function public.fabama_limite_connexion(text, text) to service_role;

create or replace function public.fabama_resoudre_membre_connexion(p_nom text)
returns table(code_membre text, user_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select m.code_membre, m.user_id
  from public.membres as m
  where m.statut = 'actif'
    and m.user_id is not null
    and lower(regexp_replace(normalize(btrim(m.nom), NFKC), '[[:space:]]+', ' ', 'g'))
      = lower(regexp_replace(normalize(btrim(p_nom), NFKC), '[[:space:]]+', ' ', 'g'))
  order by m.id
  limit 2;
$function$;

revoke all on function public.fabama_resoudre_membre_connexion(text) from public, anon, authenticated;
grant execute on function public.fabama_resoudre_membre_connexion(text) to service_role;

-- Permit the pre-authentication screen to read only active member names.
-- This is staged separately so the new frontend can be deployed before the
-- legacy SECURITY DEFINER RPC is removed in the final migration.
revoke all on table public.membres from anon;
grant select (nom) on table public.membres to anon;

drop policy if exists membres_liste_connexion_anon on public.membres;
create policy membres_liste_connexion_anon
on public.membres
for select
to anon
using (statut = 'actif' and user_id is not null);
