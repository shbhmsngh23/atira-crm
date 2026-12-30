-- Disable ingress first. Preserve the audit trail in a private schema.
BEGIN;
DO $$ BEGIN
 IF EXISTS(SELECT FROM voice_calls WHERE state='reserved') THEN RAISE EXCEPTION 'reconcile pending calls first'; END IF;
END $$;
CREATE SCHEMA voice_pilot_archive;
REVOKE ALL ON SCHEMA voice_pilot_archive FROM PUBLIC,anon,authenticated,service_role;
DROP FUNCTION voice_release_stale(uuid);
DROP FUNCTION voice_event(uuid,text,text,integer,text,text,text,integer);
ALTER TABLE voice_routes SET SCHEMA voice_pilot_archive;
ALTER TABLE voice_calls SET SCHEMA voice_pilot_archive;
ALTER TABLE voice_ledger SET SCHEMA voice_pilot_archive;
COMMIT;
