import {afterEach,expect,it,vi} from 'vitest'
import { createAdminClient } from './server'

afterEach(()=>{ vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })
it('renews service authorization on reused billing and webhook clients', async()=>{
  vi.useFakeTimers()
  vi.stubEnv('POSTGREST_JWT_SECRET','a'.repeat(40))
  const stamps:number[]=[]
  vi.stubGlobal('fetch',vi.fn(async (_url,init)=>{
    const headers=new Headers(init.headers)
    const token = headers.get('authorization')!.split('.')[1]
    const claims = JSON.parse(Buffer.from(token,'base64url').toString())
    expect(claims.exp-claims.iat).toBe(300)
    expect(headers.get('prefer')).toContain('count=exact')
    stamps.push(claims.iat)
    return new Response(null,{headers:{'content-range':'0-0/1'}})
  }))
  const db=createAdminClient()
  for (let i=0;i<2;i++) {
    const result=await db.from('account_memberships').select('user_id',{head:true,count:'exact'})
    expect(result.count).toBe(1)
    vi.advanceTimersByTime(360000)
  }
  expect(stamps[1]-stamps[0]).toBe(360)
})
