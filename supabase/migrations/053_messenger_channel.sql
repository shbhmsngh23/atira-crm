-- Facebook Messenger channel support. Page tokens are encrypted by the
-- application before they are stored; only workspace admins can manage them.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS messenger_scoped_user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS contacts_account_messenger_user_unique
  ON contacts(account_id, messenger_scoped_user_id)
  WHERE messenger_scoped_user_id IS NOT NULL;

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_channel_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_channel_check
  CHECK (channel IN ('whatsapp', 'instagram', 'messenger'));

CREATE TABLE IF NOT EXISTS messenger_config (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL UNIQUE REFERENCES accounts(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL UNIQUE,
  page_name TEXT NOT NULL,
  access_token TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'disconnected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE messenger_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS messenger_config_select ON messenger_config;
CREATE POLICY messenger_config_select ON messenger_config FOR SELECT TO authenticated
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS messenger_config_insert ON messenger_config;
CREATE POLICY messenger_config_insert ON messenger_config FOR INSERT TO authenticated
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS messenger_config_update ON messenger_config;
CREATE POLICY messenger_config_update ON messenger_config FOR UPDATE TO authenticated
  USING (is_account_member(account_id, 'admin')) WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS messenger_config_delete ON messenger_config;
CREATE POLICY messenger_config_delete ON messenger_config FOR DELETE TO authenticated
  USING (is_account_member(account_id, 'admin'));
GRANT SELECT, INSERT, UPDATE, DELETE ON messenger_config TO authenticated, service_role;
