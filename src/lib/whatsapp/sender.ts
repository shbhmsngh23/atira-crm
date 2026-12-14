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
