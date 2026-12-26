-- Expose only active member names to unauthenticated login screens.
-- Column-level grants and RLS prevent access to member codes, IDs and contact data.

drop function if exists public.membres_connexion();

revoke all on table public.membres from anon;
grant select (nom) on table public.membres to anon;

drop policy if exists membres_liste_connexion_anon on public.membres;
create policy membres_liste_connexion_anon
on public.membres
for select
to anon
using (statut = 'actif' and user_id is not null);
