import { it, expect } from 'vitest'
import { humanAgentRequired as check } from './reply-window'
const day = 86400000
it('limits extended support to approved human replies', () => {
  expect(check(day-1,true,false)).toBe(false)
  expect(check(day,false,true)).toBe(true)
  expect(check(day*7-1,false,true)).toBe(true)
  expect(()=>check(day,true,true)).toThrow(/24/)
  expect(()=>check(day,false,false)).toThrow(/approval/)
  for (const age of [day*7,NaN,-1]) expect(()=>check(age,false,true)).toThrow()
})
