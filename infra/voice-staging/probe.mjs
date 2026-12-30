import {sealCall, pilotPhone, pilotWaba} from '../../src/lib/voice/envelope.ts'
import {writeFileSync} from 'node:fs'
const value={account:'fixture',org:1,config:2,workflow:3,waba:pilotWaba,phone:pilotPhone,
call:{id:'synthetic',from:'15550000000',to:'15556366227',event:'terminate',timestamp:Math.floor(Date.now()/1000),duration:2}}
writeFileSync('sample.envelope',sealCall(value,'aa'.repeat(32)))
