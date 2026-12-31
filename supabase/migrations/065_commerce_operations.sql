BEGIN;
SET LOCAL lock_timeout='3s';
ALTER TABLE public.commerce_stores
 ADD COLUMN IF NOT EXISTS admin_token text,
 ADD COLUMN IF NOT EXISTS inventory jsonb,
 ADD COLUMN IF NOT EXISTS synced_at timestamptz,
 ADD COLUMN IF NOT EXISTS sync_due timestamptz,
 ADD COLUMN IF NOT EXISTS sync_failed boolean NOT NULL DEFAULT false;
ALTER TABLE public.commerce_carts
 ADD COLUMN IF NOT EXISTS recovery_due timestamptz,
 ADD COLUMN IF NOT EXISTS recovery_template uuid,
 ADD COLUMN IF NOT EXISTS recovery_revision uuid,
 ADD COLUMN IF NOT EXISTS recovery_phone text,
 ADD COLUMN IF NOT EXISTS recovery_result text,
 ADD COLUMN IF NOT EXISTS finance jsonb,
 ADD COLUMN IF NOT EXISTS refund_state text,
 ADD COLUMN IF NOT EXISTS refund_by uuid,
 ADD COLUMN IF NOT EXISTS refund_at timestamptz;
CREATE INDEX IF NOT EXISTS commerce_due ON public.commerce_carts(recovery_due) WHERE state='waiting' AND recovery_due IS NOT NULL;
CREATE INDEX IF NOT EXISTS store_due ON public.commerce_stores(sync_due) WHERE admin_token IS NOT NULL;
REVOKE ALL ON public.commerce_carts,public.commerce_stores FROM PUBLIC,anon,authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
