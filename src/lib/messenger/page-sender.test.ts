import {afterEach, expect, it, vi} from 'vitest'
import {getPageSender} from './meta'
afterEach(()=>vi.unstubAllGlobals())
function mock(ids:string[]) {
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:{code:100,error_subcode:33}},{status:400}))
    .mockResolvedValueOnce(Response.json({data:[{participants:{data:ids.map(id=>({id,name:'Person '+id}))}}]}))
  vi.stubGlobal('fetch',fetch)
  return fetch
}
it('matches the exact Page and sender using scoped conversations',async()=>{
  const fetch=mock(['12','34'])
  expect((await getPageSender('12','34','test')).name).toBe('Person 34')
  const url=fetch.mock.calls[1][0]
  expect(url.pathname).toMatch(/\/12\/conversations$/)
  expect(url.searchParams.get('user_id')).toBe('34')
})
it('never substitutes an unrelated participant, group or Page',async()=>{
  for(const ids of [['12','35'],['44','34'],['12','34','44']]){
    mock(ids)
    expect((await getPageSender('12','34','test')).name).toBeUndefined()
  }
})
it('stops on explicit denial',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:{code:10}},{status:403}))
  vi.stubGlobal('fetch',fetch)
  await expect(getPageSender('12','34','test')).rejects.toThrow()
  expect(fetch).toHaveBeenCalledTimes(1)
})
