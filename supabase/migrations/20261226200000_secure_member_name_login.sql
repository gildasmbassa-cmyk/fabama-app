-- Remove the legacy SECURITY DEFINER endpoint that exposed member codes.
-- The replacement is a column-limited RLS-protected table query.
drop function if exists public.membres_connexion();
