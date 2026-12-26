-- Retire l'énumération publique des membres après remplacement de l'écran de connexion.
-- Les utilisateurs authentifiés conservent les droits nécessaires à l'application.
revoke execute on function public.membres_connexion() from anon;

-- Retire les grants SELECT anonymes historiques.
-- RLS ne ciblait déjà pas anon sur ces tables ; ce retrait applique le moindre privilège.
revoke select on table
  public.annees,
  public.bureau,
  public.calendrier_reception,
  public.cotisations,
  public.journal,
  public.membres,
  public.prets,
  public.reports_impayes,
  public.reunions,
  public.tontine
from anon;
