'use client'
import { useCallback, useEffect, useState } from 'react'
import { PhoneIncoming, AudioLines, Wallet } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'

type State = {
  available: boolean
  enabled: boolean
  manager: boolean
  linked: boolean
  workflow: number
  calls: {
    call_id: string
    caller: string
    created_at: string
    seconds: number | null
    state: string
    charged: number | null
  }[]
  wallet?: {
    credits: number
    rate: number
    ledger: { created_at: string; action: string; delta: number }[]
  }
}
export default function Calling() {
  const [data, setData] = useState<State>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const r = await fetch('/api/voice', { cache: 'no-store', signal })
      if (!r.ok) throw new Error()
      const next = await r.json()
      if (!signal?.aborted) {
        setData(next)
        setError('')
      }
    } catch {
      if (!signal?.aborted)
        setError(
          'Could not load calling status. Check your access and try again.'
        )
    }
  }, [])
  useEffect(() => {
    const c = new AbortController()
    void load(c.signal)
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load(c.signal)
    }, 30000)
    return () => {
      c.abort()
      clearInterval(timer)
    }
  }, [load])
  async function toggle() {
    setBusy(true)
    try {
      const r = await fetch('/api/voice', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !data?.enabled }),
      })
      if (!r.ok) throw new Error()
      await load()
    } catch {
      setError(
        'Could not change routing. Check your plan and WhatsApp connection.'
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 overflow-auto p-5 md:p-8">
      <header className="flex items-center gap-3">
        <PhoneIncoming className="text-primary" />
        <h1 className="text-2xl font-semibold">WhatsApp calling</h1>
        <Badge variant="secondary">Inbound pilot</Badge>
      </header>
      {error && (
        <div role="alert">
          {error}{' '}
          <Button onClick={() => void load()} variant="outline">
            Retry
          </Button>
        </div>
      )}
      {!data && !error && <p role="status">Checking connection…</p>}
      {data && !data.available && (
        <Card className="p-6">
          <h2 className="font-semibold">
            Calling is unavailable for this workspace
          </h2>
          <p className="text-muted-foreground">
            The pilot requires the authorized WhatsApp test number, a verified
            agent mapping and a separate voice balance. Your messaging settings
            are unchanged.
          </p>
        </Card>
      )}
      {data?.available && (
        <>
          <section className="grid gap-4 md:grid-cols-2">
            <Card className="p-5">
              <h2 className="flex items-center gap-2 font-semibold">
                <AudioLines /> Test number · +1 555 636 6227
              </h2>
              <p>
                CRM routing {data.enabled ? 'enabled' : 'disabled'} ·{' '}
                {data.linked ? 'Messaging linked' : 'Messaging disconnected'}
              </p>
              <p className="text-muted-foreground text-sm">
                Atira Agents workflow {data.workflow}. This switch controls CRM
                routing only. Meta calling eligibility is unverified.
              </p>
              {data.manager && (
                <Button
                  disabled={busy || (!data.linked && !data.enabled)}
                  onClick={toggle}
                >
                  {data.enabled ? 'Disable routing' : 'Enable test routing'}
                </Button>
              )}
            </Card>
            {data.wallet && (
              <Card className="p-5">
                <h2 className="flex items-center gap-2 font-semibold">
                  <Wallet /> Voice credits
                </h2>
                <strong className="text-3xl">{data.wallet.credits}</strong>
                <p>{data.wallet.rate} credits per minute · 2 minute maximum</p>
                <p className="text-muted-foreground text-sm">
                  Separate from AI messaging credits. No live top-ups.
                </p>
              </Card>
            )}
          </section>
          <Card className="p-5">
            <h2 className="font-semibold">Recent calls</h2>
            {!data.calls.length && <p>No calls yet.</p>}
            {data.calls.map((c) => (
              <div
                key={c.call_id}
                className="flex flex-wrap justify-between gap-2 border-t pt-3"
              >
                <span>{c.caller}</span>
                <time>{new Date(c.created_at).toLocaleString()}</time>
                <Badge variant="outline">
                  {c.state === 'reserved' ? 'Awaiting settlement' : c.state}
                </Badge>
                <span>{c.seconds == null ? '—' : c.seconds + ' seconds'}</span>
              </div>
            ))}
          </Card>
          {data.wallet && (
            <Card className="p-5">
              <h2 className="font-semibold">Wallet activity</h2>
              {data.wallet.ledger.map((l, i) => (
                <div className="flex justify-between" key={i}>
                  <time>{new Date(l.created_at).toLocaleString()}</time>
                  <span>{l.action}</span>
                  <span>{l.delta}</span>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
      <p className="text-muted-foreground text-sm">
        Outbound calls, transfers, recording and transcripts are unavailable in
        this pilot.
      </p>
    </main>
  )
}
