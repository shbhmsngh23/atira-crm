'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Loader2, MessageCircle, Send } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/hooks/use-auth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

type Settings = { enabled: boolean; appId?: string; configId?: string; graphVersion?: string }
type Choice = { id: string; label?: string; name?: string; wabaId?: string }
type Choices = { whatsapp: Choice[]; instagram: Choice[]; messenger: Choice[] }
type MetaSelection = { waba_id?: string; phone_number_id?: string; instagram_account_id?: string; page_id?: string }
interface FacebookSdk {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(callback: (response: { authResponse?: { code?: string } | null }) => void, opts: Record<string, unknown>): void
}
declare global { interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void } }

function loadSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB)
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB!) }
    const script = document.createElement('script')
    script.src = 'https://connect.facebook.net/en_US/sdk.js'
    script.async = true
    script.defer = true
    script.crossOrigin = 'anonymous'
    script.onerror = () => reject(new Error('Could not load Meta sign-in. Check content blockers and try again.'))
    document.body.appendChild(script)
  })
}

function isMetaOrigin(origin: string) {
  try { const host = new URL(origin).hostname; return host === 'facebook.com' || host.endsWith('.facebook.com') } catch { return false }
}

function firstId(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.find((item) => typeof item === 'string' && /^\d+$/.test(item)) as string | undefined
  if (typeof value === 'string') {
    if (/^\d+$/.test(value)) return value
    try { return firstId(JSON.parse(value)) } catch { return undefined }
  }
  return undefined
}

export function MetaBusinessConnect({ onConnected }: { onConnected?: () => void }) {
  const { canEditSettings } = useAuth()
  const [settings, setSettings] = useState<Settings | null>(null)
  const [choices, setChoices] = useState<Choices | null>(null)
  const [selected, setSelected] = useState({ whatsapp: '', instagram: '', messenger: '' })
  const [waba, setWaba] = useState('')
  const [busy, setBusy] = useState(false)
  const selection = useRef<MetaSelection>({})
  const signupEventReceived = useRef(false)

  useEffect(() => {
    fetch('/api/meta/business-connect', { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : { enabled: false })
      .then((data: Settings) => setSettings(data))
      .catch(() => setSettings({ enabled: false }))
  }, [])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isMetaOrigin(event.origin)) return
      let payload: unknown = event.data
      if (typeof payload === 'string') { try { payload = JSON.parse(payload) } catch { return } }
      const message = payload as { type?: string; event?: string; data?: Record<string, unknown> }
      if (message?.type !== 'WA_EMBEDDED_SIGNUP') return
      if (message.event === 'CANCEL') { selection.current = {}; return }
      if (!message.event?.startsWith('FINISH')) return
      signupEventReceived.current = true
      selection.current = {
        waba_id: firstId(message.data?.waba_id),
        phone_number_id: firstId(message.data?.phone_number_id),
        instagram_account_id: firstId(message.data?.instagram_account_ids ?? message.data?.instagram_account_id),
        page_id: firstId(message.data?.page_ids ?? message.data?.page_id),
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  const loadChoices = useCallback(async (code: string) => {
    const response = await fetch('/api/meta/business-connect', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, selection: selection.current }),
    })
    const payload = await response.json()
    if (!response.ok) throw new Error(payload.error || 'Could not read the assets shared with Atira CRM.')
    const next = payload.choices as Choices
    if (!next.whatsapp.length && !next.instagram.length && !next.messenger.length) {
      throw new Error('Meta did not share any supported business assets. Go back and select at least one WhatsApp number, Instagram account, or Facebook Page.')
    }
    const suggested = payload.suggested as { whatsapp?: string; instagram?: string; messenger?: string } | undefined
    const choose = (items: Choice[], suggestion?: string) => items.find((item) => item.id === suggestion)?.id || (items.length === 1 ? items[0].id : '')
    const phone = next.whatsapp.find(item => item.id === suggested?.whatsapp)
    setWaba(phone?.wabaId || '')
    setSelected({
      whatsapp: phone?.id || '',
      instagram: choose(next.instagram, suggested?.instagram),
      messenger: choose(next.messenger, suggested?.messenger),
    })
    setChoices(next)
  }, [])

  const start = async () => {
    if (!settings?.appId || !settings.configId || !settings.graphVersion) return
    selection.current = {}
    signupEventReceived.current = false
    setBusy(true)
    try {
      const fb = await loadSdk(settings.appId, settings.graphVersion)
      fb.login((result) => {
        const code = result.authResponse?.code
        if (!code) { setBusy(false); toast.message('Meta sign-in was cancelled.'); return }
        void (async () => {
          // The popup's granular asset-selection event can arrive just
          // after FB.login invokes its callback.
          for (let attempt = 0; attempt < 10 && !signupEventReceived.current; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 150))
          }
          await loadChoices(code)
        })().catch((error) => toast.error(error instanceof Error ? error.message : 'Could not load the Meta assets.')).finally(() => setBusy(false))
      }, {
        config_id: settings.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not start Meta sign-in.')
      setBusy(false)
    }
  }

  const connectSelected = async () => {
    setBusy(true)
    try {
      const response = await fetch('/api/meta/business-connect', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...selected,
          whatsapp_waba_id: choices?.whatsapp.find((item) => item.id === selected.whatsapp)?.wabaId,
        }),
      })
      const payload = await response.json() as { error?: string; results?: Record<string, { success: boolean; error?: string; name?: string }> }
      if (!response.ok) throw new Error(payload.error || 'Could not connect selected assets.')
      const results = payload.results || {}
      const failures = Object.entries(results).filter(([, result]) => !result.success)
      const successNames = Object.entries(results).filter(([, result]) => result.success).map(([channel, result]) => `${channel}: ${result.name || 'connected'}`)
      if (successNames.length) toast.success(`Connected ${successNames.join(' · ')}`)
      for (const [channel, result] of failures) toast.error(`${channel}: ${result.error || 'Connection failed.'}`)
      if (!failures.length) { setChoices(null); onConnected?.() }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not connect selected assets.')
    } finally { setBusy(false) }
  }

  const cancelSelection = () => {
    void fetch('/api/meta/business-connect', { method: 'DELETE' }).finally(() => setChoices(null))
  }

  if (!canEditSettings) return null

  const accounts = [...new Set(choices?.whatsapp.map(item => item.wabaId).filter((id): id is string => !!id))]
  const picker = (channel: keyof Choices, label: string, Icon: typeof Camera) => choices?.[channel].length ? (
    <label className="grid gap-1.5 text-sm" key={channel}>
      <span className="flex items-center gap-2 font-medium"><Icon className="size-4" />{label}</span>
      <select disabled={busy} className="h-10 rounded-md border bg-background px-3" value={selected[channel]} onChange={(event) => setSelected((value) => ({ ...value, [channel]: event.target.value }))}>
        <option value="">Skip this channel</option>
        {choices[channel].filter(item => channel !== 'whatsapp' || item.wabaId === waba).map((item) => <option key={item.id} value={item.id}>{item.label || item.name || item.id}</option>)}
      </select>
    </label>
  ) : null

  return <Card className="mb-4">
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><MessageCircle className="size-5" />Connect your Meta business</CardTitle>
      <CardDescription>Choose your business portfolio in Facebook, then confirm your Page and Instagram account. If Meta shares WhatsApp accounts, choose an account and its phone number here.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {!choices ? <>
        <Button onClick={() => void start()} disabled={busy || !settings?.enabled}>
          {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Send className="mr-2 size-4" />}
          {busy ? 'Signing in with Meta…' : 'Continue with Facebook'}
        </Button>
        {!settings?.enabled && <p role="status" className="text-sm text-amber-600">Meta’s unified Business Login configuration is not set up yet. An administrator must create and add the configuration ID before customers can connect assets.</p>}
      </> : <>
        <div className="grid gap-3 md:grid-cols-2">
          {picker('messenger', 'Facebook Page', Send)}
          {picker('instagram', 'Instagram account', Camera)}
          {accounts.length > 0 && <label className="grid gap-1.5 text-sm">
            WhatsApp Business Account
            <select disabled={busy} className="h-10 rounded-md border bg-background px-3" value={waba}
              onChange={event => {
                setWaba(event.target.value)
                setSelected(value => ({ ...value, whatsapp: '' }))
              }}>
              <option value="">Choose an account or skip</option>
              {accounts.map(id => <option key={id} value={id}>WABA {id}</option>)}
            </select>
          </label>}
          {waba && picker('whatsapp', 'WhatsApp number', MessageCircle)}
        </div>
        <p className="text-xs text-muted-foreground">This workspace currently supports one connected asset per channel. You can skip a channel and connect it later. Only the assets selected here will be connected.</p>
        <div className="flex gap-2">
          <Button onClick={() => void connectSelected()} disabled={busy || (!!waba && !selected.whatsapp) || !selected.whatsapp && !selected.instagram && !selected.messenger}>
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />}Connect selected assets
          </Button>
          <Button variant="outline" disabled={busy} onClick={cancelSelection}>Cancel</Button>
        </div>
      </>}
    </CardContent>
  </Card>
}
