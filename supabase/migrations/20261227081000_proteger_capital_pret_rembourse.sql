-- Empêcher une modification rétroactive du capital d'un prêt dès qu'un remboursement
-- individualisé existe. Les montants AG antérieurs restent modifiables avant cela.
begin;

create or replace function public.cotisation_vers_pret(c public.cotisations)
returns void
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  n integer;
  s integer;
  v_pret_id integer;
begin
  if coalesce(c.emprunt, 0) <= 0 then return; end if;

  select count(*), coalesce(sum(capital), 0), min(id)
    into n, s, v_pret_id
  from public.prets
  where membre_id = c.membre_id
    and annee = c.annee
    and mois_emprunt = c.mois;

  if n = 0 then
    insert into public.prets(
      annee, membre_id, membre_nom, type_credit, capital, taux,
      mois_emprunt, mois_limite, montant_rembourse, statut, notes
    )
    values (
      c.annee, c.membre_id, null, 'ordinaire', c.emprunt, 10,
      c.mois, c.mois + 2, 0, 'en cours',
      'Créé automatiquement depuis la saisie AG — vérifier type et remboursements.'
    );
  elsif n = 1 and s <> c.emprunt then
    if exists (
      select 1 from public.remboursements_prets r
      where r.pret_id = v_pret_id and r.annule_le is null
    ) then
      raise exception 'Capital non modifiable depuis la saisie AG : ce prêt possède déjà des remboursements individualisés. Utilisez le journal des prêts.'
        using errcode = '23514';
    end if;
    update public.prets
    set capital = c.emprunt, updated_at = now()
    where id = v_pret_id;
  end if;
end
$function$;

commit;
