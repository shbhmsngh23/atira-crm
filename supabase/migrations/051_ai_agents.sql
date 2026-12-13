-- Multi-agent workspace support. Credentials remain AES-256-GCM encrypted
-- by the app. Each agent can own a prompt, model, reply channels, knowledge
-- access, handoff target, and activation state.
CREATE TABLE IF NOT EXISTS ai_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description text,
  provider text NOT NULL CHECK (provider IN ('openai', 'anthropic', 'gemini')),
  model text NOT NULL,
  api_key text NOT NULL,
  embeddings_api_key text,
  system_prompt text,
  channels text[] NOT NULL DEFAULT ARRAY['whatsapp']::text[],
  tools text[] NOT NULL DEFAULT ARRAY['knowledge_search', 'human_handoff']::text[],
  priority integer NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),
  is_active boolean NOT NULL DEFAULT false,
  auto_reply_enabled boolean NOT NULL DEFAULT false,
  auto_reply_max_per_conversation integer NOT NULL DEFAULT 3
    CHECK (auto_reply_max_per_conversation BETWEEN 1 AND 20),
  handoff_agent_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ai_agents_channels_check CHECK (
    cardinality(channels) > 0 AND channels <@ ARRAY['whatsapp', 'instagram']::text[]
  ),
  CONSTRAINT ai_agents_tools_check CHECK (
    tools <@ ARRAY['knowledge_search', 'contact_profile', 'human_handoff']::text[]
  )
);

CREATE INDEX IF NOT EXISTS ai_agents_reply_selection_idx
  ON ai_agents (account_id, priority DESC, created_at ASC)
  WHERE is_active AND auto_reply_enabled;

ALTER TABLE ai_configs DROP CONSTRAINT IF EXISTS ai_configs_provider_check;
ALTER TABLE ai_configs ADD CONSTRAINT ai_configs_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'gemini'));
ALTER TABLE ai_usage_log DROP CONSTRAINT IF EXISTS ai_usage_log_provider_check;
ALTER TABLE ai_usage_log ADD CONSTRAINT ai_usage_log_provider_check
  CHECK (provider IN ('openai', 'anthropic', 'gemini'));

ALTER TABLE ai_agents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS ai_agents_select ON ai_agents;
CREATE POLICY ai_agents_select ON ai_agents FOR SELECT
  USING (is_account_member(account_id));
DROP POLICY IF EXISTS ai_agents_insert ON ai_agents;
CREATE POLICY ai_agents_insert ON ai_agents FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_agents_update ON ai_agents;
CREATE POLICY ai_agents_update ON ai_agents FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS ai_agents_delete ON ai_agents;
CREATE POLICY ai_agents_delete ON ai_agents FOR DELETE
  USING (is_account_member(account_id, 'admin'));
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_agents TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.update_ai_agents_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS ai_agents_updated_at ON ai_agents;
CREATE TRIGGER ai_agents_updated_at BEFORE UPDATE ON ai_agents
  FOR EACH ROW EXECUTE FUNCTION public.update_ai_agents_updated_at();

-- Preserve an existing single assistant as the first agent without exposing
-- or re-encrypting its already encrypted provider keys.
INSERT INTO ai_agents (
  account_id, created_by, name, provider, model, api_key, embeddings_api_key,
  system_prompt, channels, tools, is_active, auto_reply_enabled,
  auto_reply_max_per_conversation, handoff_agent_id, created_at, updated_at
)
SELECT account_id, created_by, 'Default AI Agent', provider, model, api_key,
  embeddings_api_key, system_prompt, ARRAY['whatsapp', 'instagram']::text[],
  ARRAY['knowledge_search', 'human_handoff']::text[], is_active,
  auto_reply_enabled, auto_reply_max_per_conversation, handoff_agent_id,
  created_at, updated_at
FROM ai_configs
WHERE NOT EXISTS (
  SELECT 1 FROM ai_agents a WHERE a.account_id = ai_configs.account_id
);
