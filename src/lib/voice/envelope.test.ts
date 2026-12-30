import { expect, it } from 'vitest'
import { pilotEvent, pilotPhone, pilotWaba, sealCall } from './envelope'
const change = {
  field: 'calls',
  value: {
    metadata: {
      phone_number_id: pilotPhone,
      display_phone_number: '15556366227',
    },
  },
}
const caller = '15550000000'
const call = {
  id: 'sample',
  from: '+' + caller,
  to: '+15556366227',
  timestamp: String(Math.floor(Date.now() / 1000)),
  event: 'connect',
  direction: 'USER_INITIATED',
  session: { sdp_type: 'offer', sdp: 'v=0' },
}
it('only accepts the mapped test account, caller and offer', () => {
  expect(pilotEvent(pilotWaba, change, call, caller)).toBe(true)
  expect(pilotEvent('wrong', change, call, caller)).toBe(false)
  expect(pilotEvent(pilotWaba, change, call, undefined)).toBe(false)
  for (const patch of [
    { timestamp: '1' },
    { direction: 'BUSINESS_INITIATED' },
    { to: '123' },
    { from: '123' },
    { session: undefined },
    { event: 'terminate', duration: -1 },
  ])
    expect(pilotEvent(pilotWaba, change, { ...call, ...patch }, caller)).toBe(
      false
    )
  expect(
    pilotEvent(
      pilotWaba,
      change,
      { ...call, timestamp: '1', event: 'terminate', duration: 15 },
      caller
    )
  ).toBe(true)
})
it('seals retries independently and requires a full key', () => {
  const key = 'ab'.repeat(32)
  expect(sealCall(call, key)).not.toEqual(sealCall(call, key))
  expect(() => sealCall(call, 'bad')).toThrow()
})
