-- The browser may list member names, but must never receive member codes.
-- Deploy the new member-login Edge Function and frontend before applying this migration.
drop function if exists public.membres_connexion();

create function public.membres_connexion()
returns table(nom text)
language sql
stable
security definer
set search_path = ''
as $function$
  select m.nom
  from public.membres as m
  where m.statut = 'actif'
    and m.user_id is not null
  order by upper(translate(
    m.nom,
    'ÉÈÊËÀÂÄÎÏÔÖÛÜÇéèêëàâäîïôöûüç',
    'EEEEAAAIIOOUUCeeeeaaaiioouuc'
  ));
$function$;

revoke all on function public.membres_connexion() from public;
revoke all on function public.membres_connexion() from anon, authenticated;
grant execute on function public.membres_connexion() to anon, authenticated;
