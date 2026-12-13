-- Instagram Messaging support. Credentials are encrypted by the app and
-- readable only to workspace admins; inbound event processing uses service role.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS instagram_scoped_user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_instagram_user_unique
  ON contacts(account_id, instagram_scoped_user_id)
  WHERE instagram_scoped_user_id IS NOT NULL;

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'whatsapp';
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'instagram'));
CREATE UNIQUE INDEX IF NOT EXISTS conversations_contact_channel_unique
  ON conversations(account_id, contact_id, channel);
DROP INDEX IF EXISTS idx_conversations_account_contact;

CREATE OR REPLACE FUNCTION public.increment_conversation_unread(p_conversation_id UUID)
RETURNS VOID LANGUAGE SQL SECURITY DEFINER SET search_path = public AS $$
  UPDATE conversations SET unread_count = COALESCE(unread_count, 0) + 1,
    status = 'open', updated_at = NOW() WHERE id = p_conversation_id;
$$;
ALTER FUNCTION public.increment_conversation_unread(UUID) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.increment_conversation_unread(UUID) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.increment_conversation_unread(UUID) TO service_role;

CREATE TABLE IF NOT EXISTS instagram_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  instagram_account_id TEXT NOT NULL,
  access_token TEXT NOT NULL,
  verify_token TEXT NOT NULL,
  username TEXT,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE instagram_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS instagram_config_select ON instagram_config;
CREATE POLICY instagram_config_select ON instagram_config FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS instagram_config_insert ON instagram_config;
CREATE POLICY instagram_config_insert ON instagram_config FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS instagram_config_update ON instagram_config;
CREATE POLICY instagram_config_update ON instagram_config FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS instagram_config_delete ON instagram_config;
CREATE POLICY instagram_config_delete ON instagram_config FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON instagram_config TO authenticated, service_role;
