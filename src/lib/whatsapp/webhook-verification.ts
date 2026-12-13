import crypto from 'node:crypto'

/**
 * Verify the app-level Meta webhook challenge. This token is configured
 * once in the Meta app dashboard, before any customer has connected an
 * asset. Per-workspace tokens remain supported by the route handlers for
 * older/manual configurations.
 */
export function verifyMetaWebhookChallenge(candidate: string | null): boolean {
  const expected = process.env.META_WEBHOOK_VERIFY_TOKEN?.trim()
  if (!expected || !candidate) return false

  const suppliedBytes = Buffer.from(candidate)
  const expectedBytes = Buffer.from(expected)
  return suppliedBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(suppliedBytes, expectedBytes)
}
