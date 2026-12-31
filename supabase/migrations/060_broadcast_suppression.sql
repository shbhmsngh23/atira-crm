BEGIN;
SET LOCAL lock_timeout='2s';
-- Keep opt-outs across contact deletion and reimport. Never infer opt-in from a new message.
CREATE TABLE IF NOT EXISTS public.broadcast_suppressions (
 account_id uuid REFERENCES public.accounts(id) ON DELETE CASCADE,
 phone text CHECK (phone ~ '^[0-9]{7,15}$'),
 stopped_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id,phone)
);
ALTER TABLE public.broadcast_suppressions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_suppressions FROM PUBLIC,anon,authenticated;
GRANT SELECT, INSERT ON public.broadcast_suppressions TO service_role;
CREATE OR REPLACE FUNCTION public.record_broadcast_stop() RETURNS trigger
 LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
 IF current_user IN ('service_role','postgres') THEN
   INSERT INTO public.broadcast_suppressions(account_id,phone)
   SELECT c.account_id,regexp_replace(p.phone,'[^0-9]','','g')
   FROM public.conversations c JOIN public.contacts p ON p.id=c.contact_id AND p.account_id=c.account_id
   WHERE c.id=NEW.conversation_id AND c.channel='whatsapp'
   AND regexp_replace(p.phone,'[^0-9]','','g') ~ '^[0-9]{7,15}$'
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS broadcast_stop ON public.messages;
CREATE TRIGGER broadcast_stop AFTER INSERT ON public.messages FOR EACH ROW
 WHEN (NEW.sender_type='customer' AND NEW.content_type='text'
 AND upper(btrim(NEW.content_text)) IN ('STOP','UNSUBSCRIBE','STOP ALL','STOPALL'))
 EXECUTE FUNCTION public.record_broadcast_stop();
CREATE OR REPLACE FUNCTION public.broadcast_allowed(workspace uuid,destination text)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT workspace IS NOT NULL AND destination ~ '^[0-9]{7,15}$'
 AND (current_setting('role')='service_role' OR public.is_account_member(workspace,'agent'))
 AND NOT EXISTS (SELECT 1 FROM public.broadcast_suppressions WHERE account_id=workspace AND phone=destination)
$$;
REVOKE ALL ON FUNCTION public.broadcast_allowed(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.broadcast_allowed(uuid,text) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;

-- Run after the trigger transaction so the historical scan does not block webhook inserts.
INSERT INTO public.broadcast_suppressions(account_id,phone)
SELECT DISTINCT c.account_id,regexp_replace(p.phone,'[^0-9]','','g')
FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
JOIN public.contacts p ON p.id=c.contact_id AND p.account_id=c.account_id
WHERE c.channel='whatsapp' AND m.sender_type='customer' AND m.content_type='text'
  AND upper(btrim(m.content_text)) IN ('STOP','UNSUBSCRIBE','STOP ALL','STOPALL')
  AND regexp_replace(p.phone,'[^0-9]','','g') ~ '^[0-9]{7,15}$'
ON CONFLICT DO NOTHING;
