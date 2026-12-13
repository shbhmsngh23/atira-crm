-- Platform-managed models and prepaid AI credit billing.
ALTER TABLE ai_agents ADD COLUMN IF NOT EXISTS key_source text NOT NULL DEFAULT 'byok';
ALTER TABLE ai_agents ALTER COLUMN api_key DROP NOT NULL;
ALTER TABLE ai_agents DROP CONSTRAINT IF EXISTS ai_agents_key_source_check;
ALTER TABLE ai_agents ADD CONSTRAINT ai_agents_key_source_check
  CHECK (key_source IN ('byok', 'platform'));
ALTER TABLE ai_agents DROP CONSTRAINT IF EXISTS ai_agents_api_key_source_check;
ALTER TABLE ai_agents ADD CONSTRAINT ai_agents_api_key_source_check
  CHECK ((key_source = 'byok' AND api_key IS NOT NULL) OR key_source = 'platform');
ALTER TABLE ai_usage_log ADD COLUMN IF NOT EXISTS key_source text NOT NULL DEFAULT 'byok';
ALTER TABLE ai_usage_log ADD COLUMN IF NOT EXISTS credits_charged bigint NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS ai_platform_models (
  provider text NOT NULL CHECK (provider IN ('openai', 'anthropic', 'gemini')),
  model text NOT NULL,
  api_key text NOT NULL,
  is_enabled boolean NOT NULL DEFAULT false,
  input_credits_per_million bigint NOT NULL DEFAULT 0 CHECK (input_credits_per_million >= 0),
  output_credits_per_million bigint NOT NULL DEFAULT 0 CHECK (output_credits_per_million >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, model)
);
ALTER TABLE ai_platform_models ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_platform_models_select ON ai_platform_models;
CREATE POLICY ai_platform_models_select ON ai_platform_models FOR SELECT TO authenticated
  USING (is_enabled);
GRANT SELECT ON ai_platform_models TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_platform_models TO service_role;

CREATE TABLE IF NOT EXISTS ai_credit_packages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  credits bigint NOT NULL CHECK (credits > 0),
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ai_credit_packages ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_credit_packages_select ON ai_credit_packages;
CREATE POLICY ai_credit_packages_select ON ai_credit_packages FOR SELECT TO authenticated
  USING (is_active);
GRANT SELECT ON ai_credit_packages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_credit_packages TO service_role;

CREATE TABLE IF NOT EXISTS ai_credit_balances (
  account_id uuid PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  balance_credits bigint NOT NULL DEFAULT 0 CHECK (balance_credits >= 0),
  reserved_credits bigint NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ai_credit_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_credit_balances_select ON ai_credit_balances;
CREATE POLICY ai_credit_balances_select ON ai_credit_balances FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
GRANT SELECT ON ai_credit_balances TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_credit_balances TO service_role;

CREATE TABLE IF NOT EXISTS ai_credit_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  reserved_credits bigint NOT NULL CHECK (reserved_credits > 0),
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'settled', 'released')),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
ALTER TABLE ai_credit_reservations ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_credit_reservations TO service_role;

CREATE TABLE IF NOT EXISTS ai_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  delta_credits bigint NOT NULL CHECK (delta_credits <> 0),
  reason text NOT NULL CHECK (reason IN ('purchase', 'auto_reply', 'draft', 'refund', 'admin_adjustment')),
  reference_id text NOT NULL UNIQUE,
  description text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_credit_ledger_account_created_idx
  ON ai_credit_ledger(account_id, created_at DESC);
ALTER TABLE ai_credit_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_credit_ledger_select ON ai_credit_ledger;
CREATE POLICY ai_credit_ledger_select ON ai_credit_ledger FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
GRANT SELECT ON ai_credit_ledger TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_credit_ledger TO service_role;

CREATE TABLE IF NOT EXISTS ai_credit_payment_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  razorpay_payment_link_id text NOT NULL UNIQUE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  package_id uuid REFERENCES ai_credit_packages(id) ON DELETE SET NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  credits bigint NOT NULL CHECK (credits > 0),
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'expired', 'cancelled')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE ai_credit_payment_links ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_credit_payment_links TO service_role;

CREATE OR REPLACE FUNCTION public.reserve_ai_credits(p_account_id uuid, p_credits bigint)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE reservation_id uuid := gen_random_uuid();
BEGIN
  IF p_credits <= 0 THEN RETURN NULL; END IF;
  INSERT INTO ai_credit_balances(account_id) VALUES (p_account_id) ON CONFLICT DO NOTHING;
  UPDATE ai_credit_balances SET reserved_credits = reserved_credits + p_credits, updated_at = now()
   WHERE account_id = p_account_id AND balance_credits - reserved_credits >= p_credits;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO ai_credit_reservations(id, account_id, reserved_credits)
   VALUES (reservation_id, p_account_id, p_credits);
  RETURN reservation_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_ai_credits(p_reservation_id uuid, p_actual_credits bigint, p_reason text, p_reference_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE reservation ai_credit_reservations%ROWTYPE;
BEGIN
  SELECT * INTO reservation FROM ai_credit_reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.status <> 'reserved' OR p_actual_credits < 0 THEN RETURN false; END IF;
  UPDATE ai_credit_balances SET
    balance_credits = balance_credits - p_actual_credits,
    reserved_credits = reserved_credits - reservation.reserved_credits,
    updated_at = now()
   WHERE account_id = reservation.account_id
     AND balance_credits >= p_actual_credits
     AND balance_credits - p_actual_credits >= reserved_credits - reservation.reserved_credits;
  IF NOT FOUND THEN RETURN false; END IF;
  IF p_actual_credits > 0 THEN
    INSERT INTO ai_credit_ledger(account_id, delta_credits, reason, reference_id)
      VALUES (reservation.account_id, -p_actual_credits, p_reason, p_reference_id);
  END IF;
  UPDATE ai_credit_reservations SET status = 'settled', settled_at = now() WHERE id = p_reservation_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_ai_credits(p_reservation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE reservation ai_credit_reservations%ROWTYPE;
BEGIN
  SELECT * INTO reservation FROM ai_credit_reservations WHERE id = p_reservation_id FOR UPDATE;
  IF NOT FOUND OR reservation.status <> 'reserved' THEN RETURN false; END IF;
  UPDATE ai_credit_balances SET reserved_credits = reserved_credits - reservation.reserved_credits, updated_at = now()
    WHERE account_id = reservation.account_id AND reserved_credits >= reservation.reserved_credits;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE ai_credit_reservations SET status = 'released', settled_at = now() WHERE id = p_reservation_id;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.credit_ai_account(p_account_id uuid, p_credits bigint, p_reason text, p_reference_id text, p_description text DEFAULT NULL)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_credits <= 0 THEN RAISE EXCEPTION 'credits must be positive'; END IF;
  INSERT INTO ai_credit_ledger(account_id, delta_credits, reason, reference_id, description)
    VALUES (p_account_id, p_credits, p_reason, p_reference_id, p_description)
    ON CONFLICT (reference_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN (SELECT balance_credits FROM ai_credit_balances WHERE account_id = p_account_id);
  END IF;
  INSERT INTO ai_credit_balances(account_id, balance_credits) VALUES (p_account_id, p_credits)
    ON CONFLICT (account_id) DO UPDATE SET balance_credits = ai_credit_balances.balance_credits + EXCLUDED.balance_credits, updated_at = now();
  RETURN (SELECT balance_credits FROM ai_credit_balances WHERE account_id = p_account_id);
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_ai_credits(uuid, bigint) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.settle_ai_credits(uuid, bigint, text, text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.release_ai_credits(uuid) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.credit_ai_account(uuid, bigint, text, text, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_credits(uuid, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_ai_credits(uuid, bigint, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_ai_credits(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.credit_ai_account(uuid, bigint, text, text, text) TO service_role;
