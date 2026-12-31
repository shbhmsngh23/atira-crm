BEGIN;
SET LOCAL lock_timeout='2s';
CREATE TABLE IF NOT EXISTS public.agent_schedule (
 account_id uuid NOT NULL, user_id uuid NOT NULL,
 available boolean NOT NULL DEFAULT true,
 skills text[] NOT NULL DEFAULT '{}',
 capacity integer CHECK (capacity BETWEEN 1 AND 10000),
 zone text NOT NULL DEFAULT 'Asia/Kolkata',
 weekdays integer[] NOT NULL DEFAULT '{1,2,3,4,5,6,7}',
 starts integer NOT NULL DEFAULT 0 CHECK (starts BETWEEN 0 AND 1439),
 ends integer NOT NULL DEFAULT 0 CHECK (ends BETWEEN 0 AND 1439),
 PRIMARY KEY(user_id,account_id),
 FOREIGN KEY(user_id,account_id) REFERENCES public.account_memberships(user_id,account_id) ON DELETE CASCADE
);
ALTER TABLE public.agent_schedule ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_schedule FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.agent_schedule TO authenticated;
DROP POLICY IF EXISTS read_schedule ON public.agent_schedule;
CREATE POLICY read_schedule ON public.agent_schedule FOR SELECT TO authenticated USING (
 public.is_account_member(account_id,'admin') OR
 (user_id=auth.uid() AND public.is_account_member(account_id,'agent')));
CREATE OR REPLACE FUNCTION public.save_agent_schedule(workspace uuid, member_id uuid, enabled boolean,
 labels text[], max_load integer, tz text, days integer[], start_min integer, end_min integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_account_member(workspace,'admin') OR NOT EXISTS (
  SELECT 1 FROM public.account_memberships WHERE account_id=workspace AND user_id=member_id
   AND role IN ('owner','admin','agent')) THEN RAISE insufficient_privilege; END IF;
 IF NOT EXISTS (SELECT FROM pg_timezone_names WHERE name=tz)
   OR cardinality(days) NOT BETWEEN 1 AND 7 OR array_ndims(days)<>1
   OR EXISTS(SELECT FROM unnest(days) d WHERE d IS NULL OR d NOT BETWEEN 1 AND 7)
   OR cardinality(labels)>25 OR array_ndims(labels)>1 OR EXISTS(
    SELECT FROM unnest(labels) l WHERE l IS NULL OR length(btrim(l)) NOT BETWEEN 1 AND 48)
 THEN RAISE EXCEPTION 'Invalid routing settings'; END IF;
 INSERT INTO public.agent_schedule(account_id,user_id,available,skills,capacity,zone,weekdays,starts,ends)
 VALUES(workspace,member_id,enabled,ARRAY(SELECT DISTINCT lower(btrim(l)) FROM unnest(labels) l ORDER BY 1),max_load,tz,days,start_min,end_min)
 ON CONFLICT(user_id,account_id) DO UPDATE SET available=excluded.available,skills=excluded.skills,
 capacity=excluded.capacity,zone=excluded.zone,weekdays=excluded.weekdays,starts=excluded.starts,ends=excluded.ends;
END $$;
CREATE OR REPLACE FUNCTION public.set_my_availability(workspace uuid, enabled boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
 IF NOT public.is_account_member(workspace,'agent') THEN RAISE insufficient_privilege; END IF;
 INSERT INTO public.agent_schedule(account_id,user_id,available) VALUES(workspace,auth.uid(),enabled)
 ON CONFLICT(user_id,account_id) DO UPDATE SET available=excluded.available;
END $$;
REVOKE ALL ON FUNCTION public.save_agent_schedule(uuid,uuid,boolean,text[],integer,text,integer[],integer,integer),public.set_my_availability(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_agent_schedule(uuid,uuid,boolean,text[],integer,text,integer[],integer,integer),public.set_my_availability(uuid,boolean) TO authenticated;
-- An overnight interval belongs to its start day. Equal endpoints mean the whole selected day.
CREATE OR REPLACE FUNCTION public.on_shift(moment timestamptz,tz text,days integer[],start_min integer,end_min integer)
RETURNS boolean LANGUAGE sql STABLE STRICT SET search_path=pg_catalog AS $$
 WITH local_clock AS (SELECT moment AT TIME ZONE tz AS t),
 parts AS (SELECT extract(isodow FROM t)::int AS d,
   extract(hour FROM t)::int*60 + extract(minute FROM t)::int AS m FROM local_clock)
 SELECT CASE WHEN start_min=end_min THEN d=ANY(days)
  WHEN start_min<end_min THEN d=ANY(days) AND m>=start_min AND m<end_min
  ELSE (d=ANY(days) AND m>=start_min) OR (((d+5)%7+1)=ANY(days) AND m<end_min) END FROM parts
$$;
CREATE OR REPLACE FUNCTION public.route_qualified_chat(workspace uuid, person uuid, thread uuid,
 requested_agent uuid, strategy text, required_skill text) RETURNS uuid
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
  LEFT JOIN public.agent_schedule s ON s.account_id=m.account_id AND s.user_id=m.user_id
  CROSS JOIN LATERAL (SELECT count(*) AS load FROM public.conversations c
     WHERE c.account_id=workspace AND c.assigned_agent_id=m.user_id AND c.status IN ('open','pending')) busy
  WHERE m.account_id=workspace AND m.role IN ('agent','admin','owner')
    AND (requested_agent IS NULL OR m.user_id=requested_agent)
    AND (required_skill IS NULL OR lower(btrim(required_skill))=ANY(s.skills))
    AND (s.user_id IS NULL OR (s.available AND public.on_shift(statement_timestamp(),s.zone,s.weekdays,s.starts,s.ends)
      AND (s.capacity IS NULL OR busy.load<s.capacity)))
  ORDER BY CASE WHEN strategy='least_busy' THEN busy.load END,
    (m.user_id>previous) DESC, m.user_id LIMIT 1 FOR SHARE OF m;
  IF selected IS NULL THEN RETURN NULL; END IF;
  UPDATE public.conversations SET assigned_agent_id=selected, updated_at=now()
    WHERE id=target AND account_id=workspace AND contact_id=person;
  IF requested_agent IS NULL THEN
    UPDATE public.assignment_cursors SET last_agent=selected WHERE account_id=workspace;
  END IF;
  RETURN selected;
END $$;
REVOKE ALL ON FUNCTION public.route_qualified_chat(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.route_qualified_chat(uuid,uuid,uuid,uuid,text,text) TO service_role;
CREATE OR REPLACE FUNCTION public.route_team_chat(workspace uuid, person uuid, thread uuid,
 requested_agent uuid, strategy text) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT public.route_qualified_chat(workspace,person,thread,requested_agent,strategy,NULL)
$$;
NOTIFY pgrst,'reload schema';
COMMIT;
