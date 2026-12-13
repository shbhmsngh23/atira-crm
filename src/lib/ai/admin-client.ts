import { createAdminClient } from '@/lib/backend/server'
import type { SupabaseClient } from '@/lib/backend/db-types'

// Lazy, shared service-role client for the AI auto-reply path.
// Mirrors src/lib/flows/admin-client.ts and src/lib/automations/admin-client.ts
// — the inbound webhook has no `auth.uid()`, so the bot reads config +
// conversation state and sends through the service role.
let _adminClient: SupabaseClient | null = null

export function supabaseAdmin(): SupabaseClient {
  if (!_adminClient) {
    _adminClient = createAdminClient() as unknown as SupabaseClient
  }
  return _adminClient
}
