import { createCipheriv, randomBytes } from 'node:crypto'

// One independently provisioned 256-bit key per pilot workspace, never a Meta token.
export function sealCall(value: unknown, key: string, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('Invalid voice key')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), nonce)
  cipher.setAAD(Buffer.from('atira-wa-inbound-v1'))
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ issued: Math.floor(now / 1000), value })),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return Buffer.concat([nonce, encrypted]).toString('base64')
}

export const pilotPhone = '1596199156906398'
export const pilotWaba = '2586522745175310'
export type CallEvent = {
  id: string
  event: string
  timestamp?: string
  direction?: string
  from: string
  to: string
  duration?: number
  session?: { sdp_type?: string; sdp?: string }
}
export type CallChange = {
  field: string
  value: {
    metadata?: { phone_number_id: string; display_phone_number: string }
    calls?: CallEvent[]
  }
}
export function pilotEvent(
  waba: string,
  change: CallChange,
  call: CallEvent,
  allowed: string | undefined
) {
  if (
    waba !== pilotWaba ||
    change.field !== 'calls' ||
    change.value.metadata?.phone_number_id !== pilotPhone
  )
    return false
  if (
    !allowed ||
    !/^\d{7,15}$/.test(allowed) ||
    call.from?.replace(/^\+/, '') !== allowed ||
    call.to?.replace(/^\+/, '') !== '15556366227'
  )
    return false
  if (
    !call.id ||
    call.id.length > 512 ||
    !['USER_INITIATED', 'inbound', undefined].includes(call.direction)
  )
    return false
  if (call.event === 'terminate')
    return Number.isInteger(call.duration ?? 0) && (call.duration ?? 0) >= 0
  return (
    Math.abs(Date.now() / 1000 - Number(call.timestamp)) < 45 &&
    call.event === 'connect' &&
    call.session?.sdp_type === 'offer' &&
    !!call.session.sdp?.startsWith('v=0') &&
    call.session.sdp.length < 65536
  )
}
