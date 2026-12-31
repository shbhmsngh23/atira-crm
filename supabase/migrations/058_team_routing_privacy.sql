BEGIN;
SET LOCAL lock_timeout='2s';
ALTER TABLE public.conversations ADD COLUMN IF NOT EXISTS restricted_chat boolean NOT NULL DEFAULT false;

-- Restrict the interactive inbox. Existing account membership policies still apply.
-- Message and reaction policies join through conversations (017).
DROP POLICY IF EXISTS restricted_chat_visibility ON public.conversations;
CREATE POLICY restricted_chat_visibility ON public.conversations AS RESTRICTIVE FOR ALL TO authenticated
 USING (NOT restricted_chat OR public.is_account_member(account_id,'admin')
        OR (assigned_agent_id=auth.uid() AND public.is_account_member(account_id,'agent')))
 WITH CHECK (NOT restricted_chat OR public.is_account_member(account_id,'admin')
        OR (assigned_agent_id=auth.uid() AND public.is_account_member(account_id,'agent')));

CREATE OR REPLACE FUNCTION public.guard_chat_access() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF current_user='authenticated' AND NOT public.is_account_member(OLD.account_id,'admin')
     AND (NEW.restricted_chat IS DISTINCT FROM OLD.restricted_chat
          OR (OLD.restricted_chat AND (NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id
             OR NEW.account_id IS DISTINCT FROM OLD.account_id))) THEN
    RAISE EXCEPTION 'Only administrators can change restricted chat access' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_chat_access ON public.conversations;
CREATE TRIGGER guard_chat_access BEFORE UPDATE ON public.conversations
 FOR EACH ROW EXECUTE FUNCTION public.guard_chat_access();
DROP POLICY IF EXISTS restricted_chat_delete ON public.conversations;
CREATE POLICY restricted_chat_delete ON public.conversations AS RESTRICTIVE FOR DELETE TO authenticated
 USING (NOT restricted_chat OR public.is_account_member(account_id,'admin'));

DROP POLICY IF EXISTS restricted_history ON public.reply_history;
CREATE POLICY restricted_history ON public.reply_history AS RESTRICTIVE FOR SELECT TO authenticated
 USING (EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=reply_history.conversation_id));
DROP POLICY IF EXISTS restricted_notifications ON public.notifications;
CREATE POLICY restricted_notifications ON public.notifications AS RESTRICTIVE FOR SELECT TO authenticated
 USING (conversation_id IS NULL OR EXISTS(SELECT 1 FROM public.conversations c WHERE c.id=notifications.conversation_id));

CREATE INDEX IF NOT EXISTS open_agent_workload ON public.conversations(account_id,assigned_agent_id)
 WHERE status IN ('open','pending') AND assigned_agent_id IS NOT NULL;

-- All modes serialize per account, with rotation breaking ties at equal workloads.
CREATE OR REPLACE FUNCTION public.route_team_chat(workspace uuid, person uuid, thread uuid,
 requested_agent uuid, strategy text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  target uuid;
  previous uuid;
  selected uuid;
  owner_now uuid;
BEGIN
  IF workspace IS NULL OR person IS NULL OR strategy IS NULL OR strategy NOT IN ('specific','round_robin','least_busy')
     OR ((strategy='specific') <> (requested_agent IS NOT NULL)) THEN RETURN NULL; END IF;
  IF thread IS NULL THEN
    SELECT (array_agg(c.id))[1] INTO target FROM public.conversations c
    WHERE c.account_id=workspace AND c.contact_id=person AND c.status IN ('open','pending')
    HAVING count(*)=1;
  ELSE target := thread;
  END IF;
  IF target IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.assignment_cursors(account_id) VALUES(workspace) ON CONFLICT DO NOTHING;
  SELECT last_agent INTO previous FROM public.assignment_cursors WHERE account_id=workspace FOR UPDATE;
  SELECT c.assigned_agent_id INTO owner_now FROM public.conversations c
  WHERE c.id=target AND c.account_id=workspace AND c.contact_id=person AND NOT c.restricted_chat
    AND c.status IN ('open','pending') FOR UPDATE;
  IF NOT FOUND OR (requested_agent IS NULL AND owner_now IS NOT NULL) THEN RETURN NULL; END IF;
  SELECT m.user_id INTO selected FROM public.account_memberships m
  WHERE m.account_id=workspace AND m.role IN ('agent','admin','owner')
    AND (requested_agent IS NULL OR m.user_id=requested_agent)
  ORDER BY CASE WHEN strategy='least_busy' THEN
    (SELECT count(*) FROM public.conversations c WHERE c.account_id=workspace
     AND c.assigned_agent_id=m.user_id AND c.status IN ('open','pending')) END,
    (m.user_id>previous) DESC, m.user_id LIMIT 1 FOR SHARE OF m;
  IF selected IS NULL THEN RETURN NULL; END IF;
  UPDATE public.conversations SET assigned_agent_id=selected, updated_at=now()
    WHERE id=target AND account_id=workspace AND contact_id=person;
  IF requested_agent IS NULL THEN
    UPDATE public.assignment_cursors SET last_agent=selected WHERE account_id=workspace;
  END IF;
  RETURN selected;
END $$;
REVOKE ALL ON FUNCTION public.route_team_chat(uuid,uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.route_team_chat(uuid,uuid,uuid,uuid,text) TO service_role;
-- Preserve the previous worker contract during a rolling update.
CREATE OR REPLACE FUNCTION public.route_automation_chat(workspace uuid, person uuid, thread uuid,
 requested_agent uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT public.route_team_chat(workspace,person,thread,requested_agent,
 CASE WHEN requested_agent IS NULL THEN 'round_robin' ELSE 'specific' END)
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
