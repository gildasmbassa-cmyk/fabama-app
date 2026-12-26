-- FABAMA : rétablir la sélection du membre par son nom avant authentification.
-- La fonction ne retourne que le code et le nom des membres actifs ayant un compte.
-- L'exposition de cette liste aux visiteurs non authentifiés est volontaire pour faciliter la connexion.
grant execute on function public.membres_connexion() to anon;
