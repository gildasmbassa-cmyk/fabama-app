-- Corrige le verrouillage des annulations sans accorder UPDATE sur le journal immuable.
-- Le verrou du dossier sérialise toutes les annulations de ses paiements.
-- La vérification d'annulation est faite après acquisition du verrou.

create or replace function public.annuler_paiement_report(p_paiement_id bigint,p_note text default null)
returns json language plpgsql security invoker set search_path=''
as $function$
declare
  v_p public.paiements_reports;
  r public.reports_impayes;
  v_total integer;
  v_qui text;
  v_caisse integer;
  v_annulation_id bigint;
begin
  if not private.can_write_finances() then
    raise exception 'Réservé à la Trésorière et au Secrétaire général' using errcode='42501';
  end if;

  -- Lecture simple : aucune permission UPDATE n'est requise sur le journal.
  select * into v_p
  from public.paiements_reports
  where id=p_paiement_id and type_operation='paiement';

  if not found then raise exception 'Paiement d''impayé introuvable'; end if;

  if not exists (
    select 1 from public.annees a
    where a.annee=v_p.annee and not a.cloture
  ) then
    raise exception 'Exercice du paiement clôturé : annulation impossible';
  end if;

  -- Le dossier est le verrou commun à toutes les annulations qui le concernent.
  select * into r
  from public.reports_impayes
  where id=v_p.report_id
  for update;

  if not found then raise exception 'Dossier d''impayé introuvable'; end if;

  -- Recontrôle après le verrou : une transaction concurrente a pu annuler entre-temps.
  if exists (
    select 1 from public.paiements_reports
    where type_operation='annulation' and paiement_origine_id=v_p.id
  ) then
    raise exception 'Ce paiement a déjà été annulé';
  end if;

  select coalesce(c.remboursement,0) into v_caisse
  from public.cotisations c
  where c.annee=v_p.annee and c.mois=v_p.mois and c.membre_id=v_p.membre_id
  for update;

  if not found then raise exception 'L''écriture de caisse liée au paiement est introuvable'; end if;
  if v_caisse<v_p.montant then
    raise exception 'Le remboursement de cette période a été modifié : rapprochement nécessaire avant annulation';
  end if;
  if coalesce(r.montant_rembourse,0)<v_p.montant then
    raise exception 'Le solde du dossier ne permet pas cette annulation';
  end if;

  v_total:=coalesce(r.montant_du,0)+coalesce(r.penalite,0);
  v_qui:=coalesce((select b.nom from public.bureau b where b.id=auth.uid()),'bureau');

  update public.cotisations
  set remboursement=coalesce(remboursement,0)-v_p.montant
  where annee=v_p.annee and mois=v_p.mois and membre_id=v_p.membre_id;

  update public.reports_impayes
  set montant_rembourse=coalesce(montant_rembourse,0)-v_p.montant,
      reste_a_payer=v_total-(coalesce(montant_rembourse,0)-v_p.montant),
      updated_at=now(),
      modifie_par=v_qui,
      notes=concat_ws(chr(10),nullif(trim(coalesce(notes,'')),''),
        to_char((now() at time zone 'Africa/Douala')::date,'DD/MM/YYYY')
        ||' : annulation du paiement '||v_p.montant||' F ('||v_qui||')'
        ||coalesce(' — '||left(nullif(trim(p_note),''),200),''))
  where id=r.id;

  insert into public.paiements_reports(
    report_id,membre_id,annee,mois,type_operation,montant,
    paiement_origine_id,note,created_by,created_by_nom
  )
  values(
    v_p.report_id,v_p.membre_id,v_p.annee,v_p.mois,'annulation',
    v_p.montant,v_p.id,left(nullif(trim(p_note),''),200),auth.uid(),v_qui
  )
  returning id into v_annulation_id;

  return json_build_object(
    'id',r.id,
    'annulation_id',v_annulation_id,
    'paiement_id',v_p.id,
    'verse',coalesce(r.montant_rembourse,0)-v_p.montant,
    'reste',v_total-(coalesce(r.montant_rembourse,0)-v_p.montant),
    'annee',v_p.annee,
    'mois',v_p.mois,
    'montant',v_p.montant
  );
end
$function$;
