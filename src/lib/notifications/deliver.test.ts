import {expect,it} from 'vitest'
import {alertContent} from './deliver'
const row={id:'1',account_id:'a',user_id:'u',type:'conversation_assigned' as const,title:'Assigned',created_at:'2026-12-29'}
it('links unread alerts and ignores read alerts',()=>{
  expect(alertContent(row)?.href).toBe('/notifications')
  expect(alertContent({...row,conversation_id:'x&y'})?.href).toBe('/inbox?c=x%26y')
  expect(alertContent({...row,read_at:'now'})).toBeNull()
})

import { deliveryFailure } from './deliver'
it('alerts once on failed outbound messages only', () => {
  const row = { id:'abc', conversation_id:'thread', sender_type:'bot', status:'failed' }
  expect(deliveryFailure(row, {} )?.tag).toBe('failure:abc')
  expect(deliveryFailure(row, {status:'sent'})?.href).toContain('thread')
  expect(deliveryFailure(row, row)).toBeNull()
  expect(deliveryFailure({...row,sender_type:'customer'}, {})).toBeNull()
})
