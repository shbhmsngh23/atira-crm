-- 050_aws_cognito_identity.sql
-- Cognito owns credentials; auth.users remains a small UUID/email compatibility
-- table so the CRM's existing foreign keys and signup bootstrap trigger work.

CREATE OR REPLACE FUNCTION public.bootstrap_cognito_user(
  p_user_id uuid,
  p_email text,
  p_full_name text DEFAULT ''
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  IF auth.role() <> 'service_role' AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Cannot bootstrap another user' USING ERRCODE = '42501';
  END IF;

  INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  VALUES (
    p_user_id,
    lower(trim(p_email)),
    jsonb_build_object('full_name', COALESCE(p_full_name, '')),
    now()
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        raw_user_meta_data = EXCLUDED.raw_user_meta_data,
        email_confirmed_at = COALESCE(auth.users.email_confirmed_at, now()),
        updated_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_cognito_user(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bootstrap_cognito_user(uuid, text, text) TO authenticated, service_role;
