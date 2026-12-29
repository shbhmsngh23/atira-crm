import {expect,it} from 'vitest'
import {alertContent} from './deliver'
const row={id:'1',account_id:'a',user_id:'u',type:'conversation_assigned' as const,title:'Assigned',created_at:'2026-12-29'}
it('links unread alerts and ignores read alerts',()=>{
  expect(alertContent(row)?.href).toBe('/notifications')
  expect(alertContent({...row,conversation_id:'x&y'})?.href).toBe('/inbox?c=x%26y')
  expect(alertContent({...row,read_at:'now'})).toBeNull()
})
