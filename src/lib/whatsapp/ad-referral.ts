// Keep click identifiers and ad creative out of downstream customer webhooks.
export function adSource(value: unknown) {
  if (!value || typeof value !== 'object') return {}
  const { source_type, source_id } = value as Record<string,unknown>
  if (source_type !== 'ad' || typeof source_id !== 'string' || !/^\d{1,30}$/.test(source_id)) return {}
  return { referral: { source_type, source_id } }
}
