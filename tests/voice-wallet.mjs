import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {PGlite} from '@electric-sql/pglite'
const db=new PGlite()
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222'
await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create table accounts(id uuid primary key)')
await db.exec(readFileSync('supabase/migrations/055_voice_pilot.sql','utf8'))
for (const [i,id] of [a,b].entries()) {
 await db.query('insert into accounts values ($1)',[id])
 await db.query("insert into voice_routes values ($1,'waba',$2,$3,3,4,true,200,100)",[id,'phone'+i,i+1])
}
const event=async (id,kind='connect',duration=null,account=a)=> (await db.query("select voice_event($1,'phone0','waba',4,$2,$3,'test',$4) as result",[account,id,kind,duration])).rows[0].result
assert.equal(await event('call','connect',null,b),'unmapped')
await db.exec('set role authenticated')
await assert.rejects(event('call'),/permission denied/)
await db.exec('reset role')
await Promise.all(Array.from({length:8},()=>event('call')))
assert.equal(await event('second'),'declined')
await assert.rejects(event('call','terminate',-1),/invalid duration/)
await Promise.all([event('call','terminate',31),event('call','terminate',31)])
assert.equal(await event('call'),'ended')
assert.equal(await event('late','terminate',0),'missed')
assert.equal(await event('late'),'missed')
assert.equal((await db.query('select credits::int from voice_routes where account_id=$1',[a])).rows[0].credits,148)
assert.equal((await db.query('select count(*)::int n from voice_ledger')).rows[0].n,2)
await db.query("update voice_routes set credits=200 where account_id=$1",[a])
assert.equal(await event('dropped'),'reserved')
const sweep=async account=>(await db.query("select voice_release_stale($1) n",[account])).rows[0].n
assert.equal(await sweep(a),0)
await db.exec("update voice_calls set created_at=now()-interval '11 minutes' where call_id='dropped'")
assert.equal(await sweep(b),0)
await db.exec('set role authenticated')
await assert.rejects(sweep(a),/permission denied/)
await db.exec('reset role')
assert.equal(await sweep(a),1)
assert.equal(await sweep(a),0)
assert.equal(await event('dropped','terminate',60),'unconfirmed')
assert.equal((await db.query('select credits::int from voice_routes where account_id=$1',[a])).rows[0].credits,200)
await db.exec(readFileSync('infra/rollback/055_voice_pilot.sql','utf8'))
assert.equal((await db.query('select count(*)::int n from voice_pilot_archive.voice_ledger')).rows[0].n,4)
await db.close()
console.log('PASS voice wallet isolation, replay, credit cap, duration, ordering and rollback')
