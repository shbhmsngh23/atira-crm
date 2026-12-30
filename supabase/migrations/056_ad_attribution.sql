BEGIN;
SET LOCAL lock_timeout='2s';
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS ad_source_id text
 CHECK (ad_source_id IS NULL OR (sender_type='customer' AND ad_source_id ~ '^[0-9]{1,30}$'));
CREATE INDEX IF NOT EXISTS messages_ad_source_by_time ON public.messages(created_at,conversation_id) WHERE ad_source_id IS NOT NULL;

-- Use the caller's RLS and active workspace. Ad IDs are opaque strings, not JS numbers.
CREATE OR REPLACE FUNCTION public.inbox_ad_sources(workspace uuid,days integer)
RETURNS TABLE(ad_id text, inbound_messages bigint, distinct_chats bigint, last_seen timestamptz, recent_chat uuid)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
 SELECT m.ad_source_id,count(*),count(DISTINCT m.conversation_id),max(m.created_at),
 (array_agg(m.conversation_id ORDER BY m.created_at DESC,m.conversation_id))[1]
 FROM public.messages m JOIN public.conversations c ON c.id=m.conversation_id
 WHERE c.account_id=workspace AND public.is_account_member(workspace,'admin')
 AND c.channel='whatsapp' AND m.sender_type='customer' AND m.ad_source_id IS NOT NULL
 AND days IN (7,30,90) AND m.created_at>=now()-make_interval(days=>days) AND m.created_at<=now()
 GROUP BY m.ad_source_id ORDER BY count(DISTINCT m.conversation_id) DESC,max(m.created_at) DESC,m.ad_source_id
 LIMIT 100
$$;
REVOKE ALL ON FUNCTION public.inbox_ad_sources(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.inbox_ad_sources(uuid,integer) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
