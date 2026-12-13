ALTER TABLE ai_agents DROP CONSTRAINT IF EXISTS ai_agents_channels_check;
ALTER TABLE ai_agents ADD CONSTRAINT ai_agents_channels_check CHECK (
  cardinality(channels) > 0 AND channels <@ ARRAY['whatsapp', 'instagram', 'messenger']::text[]
);
