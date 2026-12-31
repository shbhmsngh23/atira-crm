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
it('requests the participant photo explicitly and ignores the Page photo',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:{code:100,error_subcode:33}},{status:400}))
    .mockResolvedValueOnce(Response.json({data:[{participants:{data:['12','34'].map(id=>({id,name:id,picture:{data:{url:'https://cdn.fbcdn.net/'+id,is_silhouette:false}}}))}}]}))
  vi.stubGlobal('fetch',fetch)
  expect((await getPageSender('12','34','test')).profile_pic).toBe('https://cdn.fbcdn.net/34')
  expect(fetch.mock.calls[1][0].searchParams.get('fields')).toContain('picture')
})

it('requests the documented PSID projection without extra fields first',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({
    id:'34',first_name:'Casey',last_name:'Q',profile_pic:'https://cdn.fbcdn.net/test'
  }))
  vi.stubGlobal('fetch',fetch)
  expect(await getPageSender('12','34','test')).toMatchObject({name:'Casey Q', profile_pic:'https://cdn.fbcdn.net/test'})
  expect(fetch.mock.calls[0][0].searchParams.get('fields')).toBe('first_name,last_name,profile_pic')
  expect(fetch).toHaveBeenCalledTimes(1)
})

it.each([100,10,200])('only retries a default photo projection for invalid fields (%i)',async code=>{
  const fetch=mock(['12','34'])
  fetch.mockReset()
    .mockResolvedValueOnce(Response.json({error:{code:100,error_subcode:33}},{status:400}))
    .mockResolvedValueOnce(Response.json({error:{code}},{status:400}))
    .mockResolvedValueOnce(Response.json({data:[{participants:{data:[
      {id:'12',picture:{data:{url:'page',is_silhouette:false}}},
      {id:'34',name:'Tester',...(code===100?{picture:{data:{url:'peer',is_silhouette:false}}}:{})}
    ]}}]}))
  const result=await getPageSender('12','34','test')
  expect(fetch.mock.calls[2][0].searchParams.get('fields')).toBe(code===100?'participants{id,name,picture}':'participants')
  expect(result.profile_pic).toBe(code===100?'peer':undefined)
  expect(result.name).toBe('Tester')
})
