-- FABAMA : modification atomique de la date d'AG et, pour le SG uniquement, du lieu.
-- SECURITY DEFINER est nécessaire car calendrier_reception est réservé au Secrétaire général.
-- Les rôles sont contrôlés explicitement dans la fonction ; la policy RLS n'est pas élargie.

create or replace function public.modifier_ag_fabama(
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
declare
  v_role text;
  v_date date;
  v_lieu text;
  v_rows integer;
begin
  v_role := private.current_bureau_role();

  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '42501';
  end if;

  if p_annee is null or p_mois is null or p_mois < 1 or p_mois > 12 then
    raise exception 'Exercice ou mois invalide';
  end if;

  if p_date_reunion is null and not p_modifier_lieu then
    raise exception 'Aucune modification demandée';
  end if;

  if p_date_reunion is not null and v_role not in ('Trésorière', 'Secrétaire général') then
    raise exception 'Modification de la date réservée à la Trésorière et au Secrétaire général' using errcode = '42501';
  end if;

  if p_modifier_lieu and v_role is distinct from 'Secrétaire général' then
    raise exception 'Le lieu de réception est modifiable par le Secrétaire général uniquement' using errcode = '42501';
  end if;

  if p_modifier_lieu and nullif(trim(coalesce(p_lieu, '')), '') is null then
    raise exception 'Le lieu de réception ne peut pas être vide';
  end if;

  if p_modifier_lieu and length(trim(p_lieu)) > 300 then
    raise exception 'Le lieu de réception est trop long';
  end if;

  -- Verrou de l'exercice : empêche cette opération de chevaucher une clôture
  -- qui adoptera le même protocole de verrouillage.
  perform 1
    from public.annees
   where annee = p_annee and not cloture
   for update;

  if not found then
    raise exception 'Exercice absent ou clôturé';
  end if;

  if p_date_reunion is not null then
    update public.reunions
       set date_reunion = p_date_reunion,
           modifie_par = coalesce((select b.nom from public.bureau b where b.id = auth.uid()), v_role)
     where annee = p_annee and mois = p_mois;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Réunion introuvable pour cet exercice et ce mois';
    end if;
    v_date := p_date_reunion;
  else
    select r.date_reunion into v_date
      from public.reunions r
     where r.annee = p_annee and r.mois = p_mois;
    if not found then
      raise exception 'Réunion introuvable pour cet exercice et ce mois';
    end if;
  end if;

  if p_modifier_lieu then
    update public.calendrier_reception
       set lieu = trim(p_lieu),
           updated_at = now(),
           modifie_par = coalesce((select b.nom from public.bureau b where b.id = auth.uid()), v_role)
     where annee = p_annee and mois = p_mois;
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'Calendrier de réception introuvable pour cet exercice et ce mois';
    end if;
    v_lieu := trim(p_lieu);
  else
    select c.lieu into v_lieu
      from public.calendrier_reception c
     where c.annee = p_annee and c.mois = p_mois;
  end if;

  return json_build_object(
    'annee', p_annee,
    'mois', p_mois,
    'date_reunion', v_date,
    'lieu', v_lieu,
    'lieu_modifie', p_modifier_lieu
  );
end
$function$;

revoke all on function public.modifier_ag_fabama(integer, integer, date, text, boolean) from public, anon;
grant execute on function public.modifier_ag_fabama(integer, integer, date, text, boolean) to authenticated;
