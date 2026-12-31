BEGIN;
CREATE OR REPLACE FUNCTION public.integration_mask_numbers(workspace uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT coalesce((SELECT mask_numbers FROM public.workspace_access WHERE account_id=workspace),false)
$$;
REVOKE ALL ON FUNCTION public.integration_mask_numbers(uuid) FROM PUBLIC,authenticated,anon;
GRANT EXECUTE ON FUNCTION public.integration_mask_numbers(uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
