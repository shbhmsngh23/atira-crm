BEGIN;
SET LOCAL lock_timeout='2s';

-- One serialized cursor per workspace. The marker remains useful after an agent leaves.
CREATE TABLE IF NOT EXISTS public.assignment_cursors (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  last_agent uuid
);
ALTER TABLE public.assignment_cursors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assignment_cursors FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.route_automation_chat(
  workspace uuid, person uuid, thread uuid, requested_agent uuid
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  target uuid;
  previous uuid;
  selected uuid;
  owner_now uuid;
BEGIN
  IF workspace IS NULL OR person IS NULL THEN RETURN NULL; END IF;
  -- A contact-only trigger is safe only when it identifies one active conversation.
  IF thread IS NULL THEN
    SELECT (array_agg(c.id))[1] INTO target FROM public.conversations c
    WHERE c.account_id=workspace AND c.contact_id=person AND c.status IN ('open','pending')
    HAVING count(*)=1;
  ELSE target := thread;
  END IF;
  IF target IS NULL THEN RETURN NULL; END IF;
  IF requested_agent IS NULL THEN
    INSERT INTO public.assignment_cursors(account_id) VALUES(workspace) ON CONFLICT DO NOTHING;
    SELECT last_agent INTO previous FROM public.assignment_cursors WHERE account_id=workspace FOR UPDATE;
  END IF;
  SELECT c.assigned_agent_id INTO owner_now FROM public.conversations c
  WHERE c.id=target AND c.account_id=workspace AND c.contact_id=person AND c.status IN ('open','pending')
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- Replayed webhooks and subsequent messages must not steal a manually owned thread.
  IF requested_agent IS NULL AND owner_now IS NOT NULL THEN RETURN NULL; END IF;
  SELECT m.user_id INTO selected FROM public.account_memberships m
  WHERE m.account_id=workspace AND m.role IN ('agent','admin','owner')
    AND (requested_agent IS NULL OR m.user_id=requested_agent)
  ORDER BY (m.user_id>previous) DESC, m.user_id LIMIT 1 FOR SHARE;
  IF selected IS NULL THEN RETURN NULL; END IF;
  UPDATE public.conversations SET assigned_agent_id=selected, updated_at=now()
    WHERE id=target AND account_id=workspace AND contact_id=person;
  IF requested_agent IS NULL THEN
    UPDATE public.assignment_cursors SET last_agent=selected WHERE account_id=workspace;
  END IF;
  RETURN selected;
END $$;
REVOKE ALL ON FUNCTION public.route_automation_chat(uuid,uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.route_automation_chat(uuid,uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
