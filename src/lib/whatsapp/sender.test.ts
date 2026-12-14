import { expect, it } from 'vitest'
import { isMetaTestNumber, whatsAppChatLink } from './sender'

it('requires a matching id, test name and sandbox number', () => {
  const phone = {id:'111', display_phone_number:'+1 (555) 123-4567',verified_name:'Test Number'}
  expect(isMetaTestNumber(phone, '111')).toBe(true)
  expect(isMetaTestNumber(phone, '222')).toBe(false)
  expect(isMetaTestNumber({...phone,verified_name:'Atira'}, '111')).toBe(false)
  expect(isMetaTestNumber({...phone,display_phone_number:'+1 212 123-4567'}, '111')).toBe(false)
  expect(isMetaTestNumber(null)).toBe(false)
})

it('only creates links to valid numbers and encodes arbitrary text safely', () => {
  expect(whatsAppChatLink('US.12345')).toBeNull()
  expect(whatsAppChatLink('555')).toBeNull()
  expect(whatsAppChatLink('+1 (555) 123-4567')).toBe('https://wa.me/15551234567')
  const message = 'Hello " & ?/# नमस्ते'
  const url = whatsAppChatLink('15551234567',message)!
  expect(url).not.toContain('"')
  expect(new URL(url).searchParams.get('text')).toBe(message)
})
