-- Retired legacy migration: the browser no longer calls membres_connexion().
-- The secure login reads only public.membres.nom under column-level grants and RLS.
-- Do not restore EXECUTE on the former SECURITY DEFINER RPC, which exposed member codes.
drop function if exists public.membres_connexion();
