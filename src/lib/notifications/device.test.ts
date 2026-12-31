import { expect, it } from 'vitest'
import { defaults, desktopContent, parseDevice } from './device'

const at = (h: number, m: number, prefs = defaults, tag = 'alert:1') =>
  desktopContent('Name', 'Message', tag, { ...prefs, quiet: true }, new Date(2026, 5, 1, h, m))

it('mutes across midnight with an exclusive end', () => {
  expect(at(21,59)).toBeTruthy()
  expect(at(22,0)).toBeNull()
  expect(at(7,59)).toBeNull()
  expect(at(8,0)).toBeTruthy()
})
it('supports daytime and all-day mute', () => {
  expect(at(10,0,{...defaults,start:'09:00',end:'11:00'})).toBeNull()
  expect(at(12,0,{...defaults,start:'09:00',end:'09:00'})).toBeNull()
})
it('keeps both real and requested test notices private', () => {
  expect(at(23,0,{...defaults,private:true},'atira-test')).toEqual({title:'Atira CRM',body:'Test notification'})
  expect(at(12,0,{...defaults,private:true})).toEqual({title:'Atira CRM',body:'New activity'})
})
it('validates device data and retains preview choice', () => {
  expect(parseDevice(null)).toEqual(defaults)
  expect(parseDevice('bad')).toEqual(defaults)
  expect(parseDevice('{"private":true,"start":"25:00","end":3}')).toEqual({...defaults,private:true})
})
