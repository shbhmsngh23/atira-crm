'use client'

import {useEffect,useState} from 'react'
import Link from 'next/link'
import {Button} from '@/components/ui/button'
import {BillingSettings} from '@/components/settings/billing-settings'
import {MetaBusinessConnect} from '@/components/settings/meta-business-connect'
import {EmbeddedSignupCard} from '@/components/settings/embedded-signup-card'

type Billing = {usable:boolean;canManage:boolean;subscription:{status:string}}

export default function OnboardingPage() {
  const [billing,setBilling]=useState<Billing|null>(null)
  const [error,setError]=useState(false)
  const [stage,setStage]=useState(1)
  const [version,setVersion]=useState(0)
  useEffect(()=>{
    const controller=new AbortController()
    const check=async()=>{
      try {
        const response=await fetch('/api/billing',{cache:'no-store',signal:controller.signal})
        if(!response.ok) throw new Error()
        const result:Billing=await response.json()
        if(controller.signal.aborted)return
        setError(false)
        setBilling(result)
        if(!result.usable)setStage(1)
      } catch {if(!controller.signal.aborted)setError(true)}
    }
    void check()
    window.addEventListener('focus',check)
    return ()=>{ controller.abort(); window.removeEventListener('focus',check) }
  },[version])
  return <main className="mx-auto max-w-4xl space-y-6 p-6">
    <ol className="flex gap-5 text-sm font-medium">
      {['Plan','Meta accounts','Inbox'].map((step,i)=><li key={step} aria-current={stage===i+1?'step':undefined}
        className={stage===i+1?'border-b-2 border-primary pb-2 text-primary':'text-muted-foreground'}>{i+1}. {step}</li>)}
    </ol>
    {error ? <div role="alert">Unable to verify your subscription. <Button variant="outline" onClick={()=>setVersion(v=>v+1)}>Retry</Button></div>
      : !billing ? <p role="status">Checking your plan…</p>
      : !billing.canManage ? <p>Ask a workspace admin to manage billing and channels. <Link href="/inbox" className="underline">Open inbox</Link></p>
      : stage===1 ? <>
        <h1 className="text-2xl font-semibold">Choose a plan for your workspace</h1>
        {billing.usable ? <Button onClick={()=>setStage(2)}>{billing.subscription.status==='trialing'?'Continue with trial':'Continue with current plan'}</Button>
          : <Button variant="outline" onClick={()=>setVersion(v=>v+1)}>Check payment status</Button>}
        <BillingSettings plansOnly key={version}/>
      </> : stage===2 ? <>
        <h1 className="text-2xl font-semibold">Connect your business</h1>
        <MetaBusinessConnect onConnected={()=>setStage(3)}/>
        <EmbeddedSignupCard onConnected={()=>setStage(3)}/>
        <Button variant="outline" onClick={()=>setStage(1)}>Back to plans</Button>
      </> : <>
        <h1 className="text-2xl font-semibold">Connection saved</h1>
        <p>Check your channel status in Settings, then send a test message to your business.</p>
        <div className="flex items-center gap-4"><Link href="/inbox" className="rounded-md bg-primary px-4 py-2 text-primary-foreground">Open inbox</Link>
        <Button variant="outline" onClick={()=>setStage(2)}>Connect another channel</Button>
        <Link href="/settings">Channel settings</Link></div>
      </>}
  </main>
}
