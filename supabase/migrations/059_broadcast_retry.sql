BEGIN;
SET LOCAL lock_timeout='2s';
ALTER TABLE public.broadcast_recipients
 ADD COLUMN IF NOT EXISTS retry_count smallint NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 3),
 ADD COLUMN IF NOT EXISTS retry_after timestamptz NOT NULL DEFAULT '1970-01-01',
 ADD COLUMN IF NOT EXISTS dispatch_started_at timestamptz;
CREATE INDEX IF NOT EXISTS broadcast_ready_queue ON public.broadcast_recipients(broadcast_id,retry_after,created_at)
 WHERE status='pending' AND dispatch_started_at IS NULL;
NOTIFY pgrst,'reload schema';
COMMIT;
