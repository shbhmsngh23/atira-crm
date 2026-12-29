import { expect, it } from 'vitest'
import { adSource } from './ad-referral'
it('only forwards the source of an ad click', () => {
  const valid = {source_type:'ad', source_id:'12345'}
  expect(adSource({...valid, ctwa_clid:'private', body:'private'})).toEqual({referral:valid})
  for (const v of [null,{}, {...valid,source_type:'post'}, {...valid,source_id:'bad'}]) expect(adSource(v)).toEqual({})
})
