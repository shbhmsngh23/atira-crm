import {afterEach, expect, it, vi} from 'vitest'
import {inboundAccess} from './inbound'
import {loadBillingState, type BillingState} from './server'
import {PaymentRequiredError} from '@/lib/auth/account'
vi.mock('./server',()=>({loadBillingState:vi.fn()}))
vi.mock('@/lib/auth/account',()=>({PaymentRequiredError:class extends Error {}}))
afterEach(()=>vi.restoreAllMocks())
const db = {} as Parameters<typeof loadBillingState>[0]
const off = {usable:false,ai:false,flows:false,api:false}
it('does not authorize paid actions or leak database details on failure',async()=>{
  const log=vi.spyOn(console,'error').mockImplementation(()=>{})
  for (const error of [new PaymentRequiredError('expired','subscription_expired'), new Error('private database details')]) {
    vi.mocked(loadBillingState).mockRejectedValueOnce(error)
    expect(await inboundAccess(db,'workspace')).toEqual(off)
  }
  expect(log).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(log.mock.calls)).not.toContain('private database details')
})
it('checks each workspace and each entitlement independently',async()=>{
  const plan={feature_ai:true,feature_flows:false,feature_api:false}
  vi.mocked(loadBillingState).mockResolvedValueOnce({usable:true,plan} as BillingState)
    .mockResolvedValueOnce({usable:false,plan} as BillingState)
  expect(await inboundAccess(db,'active')).toEqual({...off,usable:true,ai:true})
  expect(await inboundAccess(db,'lapsed')).toEqual(off)
  expect(loadBillingState).toHaveBeenLastCalledWith(db,'lapsed')
})
