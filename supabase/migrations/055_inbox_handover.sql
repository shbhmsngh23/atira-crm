BEGIN;
ALTER TABLE public.conversations
 ADD COLUMN IF NOT EXISTS ai_resume_at timestamptz,
 ADD COLUMN IF NOT EXISTS ai_revision integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS inbox_due ON public.conversations(ai_resume_at) WHERE ai_resume_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.reply_history (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES public.accounts ON DELETE CASCADE,
 conversation_id uuid NOT NULL REFERENCES public.conversations ON DELETE CASCADE,
 actor_id uuid, assigned_to uuid, mode text NOT NULL, resume_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reply_history_thread ON public.reply_history(conversation_id,id DESC);
ALTER TABLE public.reply_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reply_history FROM PUBLIC, authenticated, anon;
GRANT SELECT ON public.reply_history TO authenticated;
DROP POLICY IF EXISTS history_read ON public.reply_history;
CREATE POLICY history_read ON public.reply_history FOR SELECT USING (public.is_account_member(account_id,'agent'));

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK(type IN ('conversation_assigned','human_requested'));

CREATE OR REPLACE FUNCTION public.track_reply_mode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE m text;
BEGIN
 IF NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id AND NEW.assigned_agent_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM public.account_memberships WHERE account_id=NEW.account_id
 AND user_id=NEW.assigned_agent_id AND role IN ('agent','owner','admin')) THEN
   RAISE EXCEPTION 'Invalid workspace agent';
 END IF;
 IF NEW.status='closed' OR NOT NEW.ai_autoreply_disabled OR NEW.assigned_agent_id IS NULL
 OR (NEW.assigned_agent_id IS DISTINCT FROM OLD.assigned_agent_id AND NEW.ai_resume_at IS NOT DISTINCT FROM OLD.ai_resume_at)
 OR NEW.ai_handoff_summary IS NOT NULL THEN NEW.ai_resume_at:=NULL; END IF;
 NEW.ai_revision:=OLD.ai_revision;
 IF ROW(NEW.status,NEW.assigned_agent_id,NEW.ai_autoreply_disabled,NEW.ai_resume_at,NEW.ai_handoff_summary)
 IS NOT DISTINCT FROM ROW(OLD.status,OLD.assigned_agent_id,OLD.ai_autoreply_disabled,OLD.ai_resume_at,OLD.ai_handoff_summary)
 THEN RETURN NEW; END IF;
 NEW.ai_revision:=OLD.ai_revision+1;
 NEW.updated_at:=clock_timestamp();
 m:=CASE WHEN NEW.status='closed' THEN 'Resolved'
 WHEN NEW.assigned_agent_id IS NOT NULL THEN 'Human agent'
 WHEN NEW.ai_autoreply_disabled THEN 'Awaiting human'
 ELSE 'Automatic routing' END;
 INSERT INTO public.reply_history(account_id,conversation_id,actor_id,assigned_to,mode,resume_at)
 VALUES(NEW.account_id,NEW.id,NULLIF(auth.uid(),'00000000-0000-0000-0000-000000000000'),NEW.assigned_agent_id,m,NEW.ai_resume_at);
 IF m='Awaiting human' AND (NOT OLD.ai_autoreply_disabled OR OLD.assigned_agent_id IS NOT NULL OR OLD.status='closed') THEN
   INSERT INTO public.notifications(account_id,user_id,type,conversation_id,contact_id,title,body)
   SELECT NEW.account_id,a.user_id,'human_requested',NEW.id,NEW.contact_id,'Human reply needed',
     'Open the ' || NEW.channel || ' conversation to take over.'
   FROM public.account_memberships a WHERE a.account_id=NEW.account_id AND a.role IN ('owner','admin','agent');
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS track_reply_mode ON public.conversations;
CREATE TRIGGER track_reply_mode BEFORE UPDATE ON public.conversations FOR EACH ROW EXECUTE FUNCTION public.track_reply_mode();

-- Process the customer request in the message transaction, before webhook AI dispatch.
CREATE OR REPLACE FUNCTION public.route_inbound_support() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE requested boolean;
BEGIN
 requested:=coalesce(NEW.content_text,'') ~* '^[[:space:]]*((hi|hello|hey)[, !]+)?(please |can i |could i |i (want|need|would like) (to )?)?((speak|talk|chat) (with|to) |connect me (to|with) |transfer me to |get me )?((a|an|your) )?((real |live |human )?(person|agent|representative|support agent)|human|customer (service|support)|insaan se baat|मानव एजेंट)([[:space:],.!?]|$)';
 UPDATE public.conversations SET status=CASE WHEN status='closed' THEN 'open' ELSE status END,
 ai_autoreply_disabled=CASE WHEN requested THEN true ELSE ai_autoreply_disabled END,
 ai_resume_at=CASE WHEN requested THEN NULL ELSE ai_resume_at END,
 ai_handoff_summary=CASE WHEN requested THEN 'Customer requested a human reply.' ELSE ai_handoff_summary END
 WHERE id=NEW.conversation_id AND (requested OR status='closed')
 AND (last_message_at IS NULL OR NEW.created_at>=last_message_at);
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS inbound_support ON public.messages;
CREATE TRIGGER inbound_support AFTER INSERT ON public.messages FOR EACH ROW
 WHEN (NEW.sender_type='customer') EXECUTE FUNCTION public.route_inbound_support();

CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(conversation_id uuid,max_replies integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH claimed AS (
 UPDATE public.conversations SET ai_reply_count=ai_reply_count+1
 WHERE id=conversation_id AND ai_reply_count<max_replies AND status<>'closed'
 AND NOT ai_autoreply_disabled AND assigned_agent_id IS NULL RETURNING 1
 ) SELECT EXISTS(SELECT FROM claimed)
$$;
REVOKE EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid,integer) TO service_role;
-- A takeover followed by a quick resume must invalidate older generations too.
CREATE OR REPLACE FUNCTION public.claim_routed_ai_reply(conversation_id uuid,max_replies integer,expected_revision integer)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 WITH claimed AS (
 UPDATE public.conversations SET ai_reply_count=ai_reply_count+1
 WHERE id=conversation_id AND ai_revision=expected_revision AND ai_reply_count<max_replies
 AND status<>'closed' AND NOT ai_autoreply_disabled AND assigned_agent_id IS NULL RETURNING 1
 ) SELECT EXISTS(SELECT FROM claimed)
$$;
REVOKE EXECUTE ON FUNCTION public.claim_routed_ai_reply(uuid,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_routed_ai_reply(uuid,integer,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
