export type SenderInfo = { id: string; display_phone_number: string; verified_name?: string }

export function isMetaTestNumber(info?: SenderInfo | null, expectedId?: string) {
  return !!info && !!expectedId && info.id === expectedId &&
    /^1555\d{7}$/.test((info.display_phone_number ?? '').replace(/\D/g, '')) &&
    info.verified_name?.trim().toLowerCase() === 'test number'
}

export function whatsAppChatLink(phone: string, message = '') {
  if (!/^\+?[\d ()-]+$/.test(phone)) return null
  const digits = phone.replace(/\D/g, '')
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null
  const link = new URL('https://wa.me/' + digits)
  if (message.trim()) link.searchParams.set('text',message.trim())
  return link.href
}

export function businessGrantError(info: import('./meta-api').BusinessTokenInfo | undefined, waba: string, sandbox: boolean) {
  if (!info?.is_valid) return 'The Meta authorization is invalid. Reconnect with Facebook.'
  if (!sandbox && (info.expires_at !== 0 || (info.data_access_expires_at ?? 0) !== 0)) {
    return 'Meta did not return an authorization without a scheduled expiry. Use WhatsApp Embedded Signup with a non-expiring business integration token. The existing connection was preserved.'
  }
  for (const permission of ['whatsapp_business_messaging','whatsapp_business_management']) {
    const grants = info.granular_scopes?.filter(item => item.scope === permission) ?? []
    const allowed = grants.length ? grants.some(item => !item.target_ids?.length || item.target_ids.includes(waba)) : info.scopes?.includes(permission)
    if (!allowed) return 'Grant WhatsApp messaging and management access to the selected business account in Facebook.'
  }
  return null
}
