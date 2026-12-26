-- FABAMA: protocole unique de sérialisation des mutations financières et de clôture.
-- Toutes les RPC sensibles prennent le verrou avant toute lecture/écriture métier.
-- Les triggers STATEMENT couvrent aussi les écritures directes via PostgREST :
-- ils prennent le même verrou avant que PostgreSQL ne verrouille les lignes.
-- Aucun changement de données métier n'est effectué par cette migration.

begin;

-- 1) Conserver les implémentations déjà auditées sous des noms internes.
alter function public.payer_report(integer, integer, integer, integer, text)
  rename to payer_report_impl_20261226;
alter function public.annuler_paiement_report(bigint, text)
  rename to annuler_paiement_report_impl_20261226;
alter function public.cloturer_exercice(jsonb)
  rename to cloturer_exercice_impl_20261226;
alter function public.annuler_cloture()
  rename to annuler_cloture_impl_20261226;
alter function public.modifier_ag_fabama(integer, integer, date, text, boolean)
  rename to modifier_ag_fabama_impl_20261226;

-- Les implémentations sont déplacées dans le schéma privé, non exposé par PostgREST.
alter function private.payer_report_impl_20261226(integer, integer, integer, integer, text) set schema private;
alter function private.annuler_paiement_report_impl_20261226(bigint, text) set schema private;
alter function private.cloturer_exercice_impl_20261226(jsonb) set schema private;
alter function private.annuler_cloture_impl_20261226() set schema private;
alter function private.modifier_ag_fabama_impl_20261226(integer, integer, date, text, boolean) set schema private;

-- Les implémentations privées ne sont exécutables que par authenticated via les wrappers.
revoke all on function private.payer_report_impl_20261226(integer, integer, integer, integer, text) from public, anon;
revoke all on function private.annuler_paiement_report_impl_20261226(bigint, text) from public, anon;
revoke all on function private.cloturer_exercice_impl_20261226(jsonb) from public, anon;
revoke all on function private.annuler_cloture_impl_20261226() from public, anon;
revoke all on function private.modifier_ag_fabama_impl_20261226(integer, integer, date, text, boolean) from public, anon;
grant execute on function private.payer_report_impl_20261226(integer, integer, integer, integer, text) to authenticated;
grant execute on function private.annuler_paiement_report_impl_20261226(bigint, text) to authenticated;
grant execute on function private.cloturer_exercice_impl_20261226(jsonb) to authenticated;
grant execute on function private.annuler_cloture_impl_20261226() to authenticated;
grant execute on function private.modifier_ag_fabama_impl_20261226(integer, integer, date, text, boolean) to authenticated;

-- 2) Verrou transactionnel commun. La clé est réservée à FABAMA.
create or replace function private.serialiser_mutations_fabama()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return null;
end
$function$;

revoke all on function private.serialiser_mutations_fabama() from public, anon, authenticated;

-- BEFORE STATEMENT : le verrou est pris avant les verrous de lignes de la requête.
do $block$
declare
  t text;
begin
  foreach t in array array[
    'annees',
    'calendrier_reception',
    'cotisations',
    'paiements_reports',
    'prets',
    'reports_impayes',
    'reunions',
    'tontine'
  ] loop
    execute format('drop trigger if exists trg_serialiser_mutations_fabama on public.%I', t);
    execute format(
      'create trigger trg_serialiser_mutations_fabama before insert or update or delete on public.%I for each statement execute function private.serialiser_mutations_fabama()',
      t
    );
  end loop;
end
$block$;

-- 3) Points d'entrée publics : verrou acquis avant d'appeler l'implémentation.
-- SECURITY DEFINER est nécessaire ici uniquement pour garder les implémentations
-- internes non exécutables directement. Chaque implémentation conserve ses contrôles
-- de rôle basés sur auth.uid(); les signatures publiques sont limitées à authenticated.

create function public.payer_report(
  p_id integer, p_montant integer, p_annee integer, p_mois integer, p_note text default null
)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return public.payer_report_impl_20261226(p_id, p_montant, p_annee, p_mois, p_note);
end
$function$;

create function public.annuler_paiement_report(p_paiement_id bigint, p_note text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return public.annuler_paiement_report_impl_20261226(p_paiement_id, p_note);
end
$function$;

create function public.cloturer_exercice(p jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return public.cloturer_exercice_impl_20261226(p);
end
$function$;

create function public.annuler_cloture()
returns json
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return public.annuler_cloture_impl_20261226();
end
$function$;

create function public.modifier_ag_fabama(
  p_annee integer,
  p_mois integer,
  p_date_reunion date default null,
  p_lieu text default null,
  p_modifier_lieu boolean default false
)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(20261226, 15001);
  return public.modifier_ag_fabama_impl_20261226(
    p_annee, p_mois, p_date_reunion, p_lieu, p_modifier_lieu
  );
end
$function$;

-- 4) Fermeture stricte des points d'entrée et grants minimaux.
revoke all on function public.payer_report(integer, integer, integer, integer, text) from public, anon;
revoke all on function public.annuler_paiement_report(bigint, text) from public, anon;
revoke all on function public.cloturer_exercice(jsonb) from public, anon;
revoke all on function public.annuler_cloture() from public, anon;
revoke all on function public.modifier_ag_fabama(integer, integer, date, text, boolean) from public, anon;

grant execute on function public.payer_report(integer, integer, integer, integer, text) to authenticated;
grant execute on function public.annuler_paiement_report(bigint, text) to authenticated;
grant execute on function public.cloturer_exercice(jsonb) to authenticated;
grant execute on function public.annuler_cloture() to authenticated;
grant execute on function public.modifier_ag_fabama(integer, integer, date, text, boolean) to authenticated;

commit;
