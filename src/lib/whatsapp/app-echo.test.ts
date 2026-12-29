import {it,expect} from 'vitest'
import {parseAppText} from './app-echo'
import {parseSignupRequest} from './embedded-signup'
it('preserves explicit coexistence mode and rejects ambiguous mode',()=>{
  expect(parseSignupRequest({code:'abc',coexistence:true})).toMatchObject({coexistence:true})
  expect(parseSignupRequest({code:'abc',coexistence:'false'})).toHaveProperty('error')
})
it('maps only valid outbound app texts to the recipient',()=>{
  const echo={id:'wamid.test',to:'15550001111',timestamp:'1700000000',type:'text',text:{body:'Hi'}}
  const business='+1 555 000 2222'
  expect(parseAppText(echo,business)).toEqual({id:echo.id,phone:echo.to,body:'Hi',at:'2023-11-14T22:13:20.000Z'})
  for(const patch of [{to:'15550002222'},{id:''},{timestamp:'9999999999'},{type:'image'},{text:{body:''}},{to:''}])
    expect(parseAppText({...echo,...patch},business)).toBeNull()
})
