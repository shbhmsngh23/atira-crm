BEGIN;
SET LOCAL lock_timeout='3s';
CREATE TABLE IF NOT EXISTS public.commerce_stores (
 account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
 catalog text NOT NULL CHECK (catalog ~ '^[0-9]{1,30}$'),
 shop text NOT NULL CHECK(shop ~ '^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$'),
 signing_secret text NOT NULL,
 products jsonb NOT NULL CHECK(jsonb_typeof(products)='array' AND jsonb_array_length(products) BETWEEN 1 AND 200),
 revision uuid NOT NULL DEFAULT gen_random_uuid()
);
CREATE TABLE IF NOT EXISTS public.commerce_carts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL REFERENCES public.commerce_stores(account_id) ON DELETE CASCADE,
 conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
 source_message text NOT NULL,
 shop text NOT NULL,
 catalog text NOT NULL,
 items jsonb NOT NULL CHECK(jsonb_typeof(items)='array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'new' CHECK(state IN ('new','sending','waiting','reminding','reminded','ordered','closed')),
 checkout_at timestamptz,
 consent_by uuid,
 reminder_at timestamptz,
 shopify_order text,
 UNIQUE(account_id,source_message),
 UNIQUE(account_id,shop,shopify_order)
);
CREATE INDEX IF NOT EXISTS commerce_cart_lookup ON public.commerce_carts(account_id,conversation_id,created_at DESC);
ALTER TABLE public.commerce_carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commerce_stores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.commerce_stores, public.commerce_carts FROM PUBLIC, authenticated, anon;
GRANT SELECT,INSERT,UPDATE ON public.commerce_stores, public.commerce_carts TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
