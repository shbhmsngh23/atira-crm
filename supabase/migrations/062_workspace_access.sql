BEGIN;
SET LOCAL lock_timeout='2s';
CREATE TABLE IF NOT EXISTS public.workspace_access (
 account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
 mask_numbers boolean NOT NULL DEFAULT false,
 allowed cidr[] NOT NULL DEFAULT '{}',
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.workspace_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.workspace_access FROM PUBLIC,authenticated,anon;

-- The application signs this claim after verifying Cognito. Never use a browser-supplied claim.
CREATE OR REPLACE FUNCTION public.workspace_client_ip() RETURNS inet LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'atira_ip','')::inet
$$;

CREATE OR REPLACE FUNCTION public.check_workspace_access() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 rules public.workspace_access%ROWTYPE;
 mask boolean:=false;
BEGIN
 IF current_setting('role')<>'authenticated' THEN RETURN; END IF;
 SELECT a.* INTO rules FROM public.workspace_access a JOIN public.profiles p ON p.account_id=a.account_id
   WHERE p.user_id=auth.uid();
 IF FOUND THEN
  IF cardinality(rules.allowed)>0 AND NOT EXISTS(
    SELECT FROM unnest(rules.allowed) item WHERE public.workspace_client_ip() <<= item)
  THEN RAISE EXCEPTION 'Network not allowed for this workspace' USING ERRCODE='42501'; END IF;
  mask:=rules.mask_numbers AND NOT public.is_account_member(rules.account_id,'admin');
 END IF;
 PERFORM set_config('response.headers',jsonb_build_array(jsonb_build_object('X-Atira-Mask',CASE WHEN mask THEN 'yes' ELSE 'no' END))::text,true);
 PERFORM set_config('atira.checked','yes',true);
END $$;

CREATE OR REPLACE FUNCTION public.read_workspace_access(workspace uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE rules public.workspace_access%ROWTYPE;
BEGIN
 IF NOT public.is_account_member(workspace,'owner') THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO rules FROM public.workspace_access WHERE account_id=workspace;
 RETURN jsonb_build_object('current_ip',host(public.workspace_client_ip()),'enabled',coalesce(current_setting('atira.checked',true)='yes',false),
 'mask_numbers',coalesce(rules.mask_numbers,false),'allowed',coalesce(rules.allowed,'{}'::cidr[]));
END $$;

CREATE OR REPLACE FUNCTION public.save_workspace_access(workspace uuid,mask boolean,networks cidr[])
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_account_member(workspace,'owner') OR current_setting('atira.checked',true) IS DISTINCT FROM 'yes'
 THEN RAISE insufficient_privilege; END IF;
 IF networks IS NULL OR cardinality(networks)>32 OR array_ndims(networks)>1 OR EXISTS(
  SELECT FROM unnest(networks) n WHERE n IS NULL OR masklen(n)=0)
 THEN RAISE EXCEPTION 'Invalid network list'; END IF;
 IF cardinality(networks)>0 AND NOT EXISTS (SELECT FROM unnest(networks) n WHERE public.workspace_client_ip() <<= n)
 THEN RAISE EXCEPTION 'Your current IP must be included'; END IF;
 INSERT INTO public.workspace_access(account_id,mask_numbers,allowed,changed_by)
 VALUES(workspace,mask,networks,auth.uid()) ON CONFLICT(account_id) DO UPDATE SET
 mask_numbers=excluded.mask_numbers,allowed=excluded.allowed,changed_by=excluded.changed_by,changed_at=now();
END $$;
REVOKE ALL ON FUNCTION public.read_workspace_access(uuid),public.save_workspace_access(uuid,boolean,cidr[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.read_workspace_access(uuid),public.save_workspace_access(uuid,boolean,cidr[]) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
