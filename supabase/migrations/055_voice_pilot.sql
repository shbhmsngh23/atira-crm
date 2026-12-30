-- Staging only. No credentials, SDP, transcripts or recordings in these tables.
BEGIN;
CREATE TABLE voice_routes (
 account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 waba_id text NOT NULL, phone_id text UNIQUE NOT NULL,
 organization_id integer NOT NULL CHECK(organization_id>0),
 config_id integer NOT NULL CHECK(config_id>0),
 workflow_id integer NOT NULL CHECK(workflow_id>0),
 enabled boolean NOT NULL DEFAULT false,
 credits bigint NOT NULL DEFAULT 0 CHECK(credits>=0),
 rate integer NOT NULL CHECK(rate BETWEEN 1 AND 100000),
 UNIQUE(organization_id,config_id)
);
CREATE TABLE voice_calls (
 account_id uuid NOT NULL REFERENCES voice_routes(account_id) ON DELETE CASCADE,
 call_id text NOT NULL, phone_id text NOT NULL, workflow_id integer NOT NULL,
 caller text NOT NULL, state text NOT NULL CHECK(state IN ('reserved','ended','missed','declined','unconfirmed')),
 rate integer NOT NULL, held integer NOT NULL, seconds integer, charged integer,
 created_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz,
 PRIMARY KEY(account_id,call_id)
);
CREATE INDEX voice_recent ON voice_calls(account_id, created_at DESC);
CREATE TABLE voice_ledger (
 account_id uuid NOT NULL REFERENCES voice_routes(account_id) ON DELETE CASCADE,
 reference text NOT NULL, action text NOT NULL CHECK(action IN ('grant','hold','settle')),
 delta bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(account_id, reference, action)
);
ALTER TABLE voice_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON voice_routes,voice_calls,voice_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON voice_routes,voice_calls,voice_ledger TO service_role;
GRANT UPDATE(enabled) ON voice_routes TO service_role;

-- Serialize all wallet operations by locking the route. One two-minute
-- authorization per inbound call. No charge for an unanswered call.
CREATE FUNCTION voice_event(p_account uuid,p_phone text,p_waba text,p_workflow integer,
 p_id text,p_event text,p_caller text,p_seconds integer DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE r voice_routes; c voice_calls; fee integer; outcome text;
BEGIN
 IF p_event IS NULL OR p_event NOT IN ('connect','terminate') OR coalesce(length(p_id),0) NOT BETWEEN 1 AND 512 THEN
   RAISE EXCEPTION 'invalid event';
 END IF;
 SELECT * INTO r FROM voice_routes WHERE account_id=p_account AND phone_id=p_phone
   AND waba_id=p_waba AND workflow_id=p_workflow FOR UPDATE;
 IF NOT FOUND THEN RETURN 'unmapped'; END IF;
 SELECT * INTO c FROM voice_calls WHERE account_id=p_account AND call_id=p_id;
 IF FOUND THEN
   IF c.phone_id<>p_phone OR c.workflow_id<>p_workflow OR c.caller IS DISTINCT FROM p_caller THEN RETURN 'unmapped'; END IF;
   IF c.state<>'reserved' THEN RETURN c.state; END IF;
   IF p_event='connect' THEN RETURN CASE WHEN r.enabled THEN 'reserved' ELSE 'disabled' END; END IF;
   IF p_seconds IS NULL OR p_seconds NOT BETWEEN 0 AND 86400 THEN RAISE EXCEPTION 'invalid duration'; END IF;
   fee:=least(c.held,ceil(p_seconds::numeric*c.rate/60)::integer);
   outcome:=CASE WHEN p_seconds=0 THEN 'missed' ELSE 'ended' END;
   UPDATE voice_routes SET credits=credits+c.held-fee WHERE account_id=p_account;
   UPDATE voice_calls SET state=outcome,seconds=p_seconds,charged=fee,ended_at=now()
     WHERE account_id=p_account AND call_id=p_id;
   INSERT INTO voice_ledger(account_id,reference,action,delta) VALUES(p_account,p_id,'settle',c.held-fee);
   RETURN outcome;
 END IF;
 IF NOT r.enabled THEN RETURN 'disabled'; END IF;
 IF p_event='terminate' THEN outcome:='missed';
 ELSIF r.credits<2*r.rate THEN outcome:='declined';
 ELSE
   outcome:='reserved';
   UPDATE voice_routes SET credits=credits-2*r.rate WHERE account_id=p_account;
   INSERT INTO voice_ledger(account_id,reference,action,delta) VALUES(p_account,p_id,'hold',-2*r.rate);
 END IF;
 INSERT INTO voice_calls(account_id,call_id,phone_id,workflow_id,caller,state,rate,held)
 VALUES(p_account,p_id,p_phone,p_workflow,p_caller,outcome,r.rate,CASE WHEN outcome='reserved' THEN 2*r.rate ELSE 0 END);
 RETURN outcome;
END $$;
REVOKE ALL ON FUNCTION voice_event(uuid,text,text,integer,text,text,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION voice_event(uuid,text,text,integer,text,text,text,integer) TO service_role;
-- A pilot call is limited to 120 seconds. Without a terminal receipt
-- after ten minutes, refund once and retain a terminal reconciliation flag.
CREATE FUNCTION voice_release_stale(p_account uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE released bigint; n integer;
BEGIN
 PERFORM 1 FROM voice_routes WHERE account_id=p_account FOR UPDATE;
 IF NOT FOUND THEN RETURN 0; END IF;
 WITH expired AS (
   UPDATE voice_calls SET state='unconfirmed', charged=0
    WHERE account_id=p_account AND state='reserved' AND created_at<now()-interval '10 minutes'
    RETURNING account_id,call_id,held
 ), refunds AS (
   INSERT INTO voice_ledger(account_id,reference,action,delta)
   SELECT account_id,call_id,'settle',held FROM expired RETURNING delta
 )
 SELECT count(*),coalesce(sum(delta),0) INTO n,released FROM refunds;
 IF n>0 THEN UPDATE voice_routes SET credits=credits+released WHERE account_id=p_account; END IF;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION voice_release_stale(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION voice_release_stale(uuid) TO service_role;
COMMIT;
