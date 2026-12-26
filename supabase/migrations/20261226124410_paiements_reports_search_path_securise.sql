-- Durcit le search_path des RPC SECURITY DEFINER : tous les objets sont qualifiés.
alter function public.payer_report(integer, integer, integer, integer, text) set search_path = '';
alter function public.annuler_paiement_report(bigint, text) set search_path = '';
