'use client'

import { useEffect, useState } from 'react'
import { MessageCircle, Loader2, LogIn, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/hooks/use-auth'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'

type Page = { id: string; name: string }
type OAuth = { enabled: boolean; appId?: string; configId?: string; graphVersion?: string }
interface FacebookSdk {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(callback: (response: { authResponse?: { code?: string } | null }) => void, opts: Record<string, unknown>): void
}
declare global { interface Window { FB?: FacebookSdk; fbAsyncInit?: () => void } }

function loadFacebookSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB)
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB!) }
    const script = document.createElement('script')
    script.src = 'https://connect.facebook.net/en_US/sdk.js'
    script.async = true
    script.defer = true
    script.onerror = () => reject(new Error('Could not load Facebook sign-in. Check content blockers and try again.'))
    document.body.appendChild(script)
  })
}

export function MessengerConfig() {
  const { canEditSettings } = useAuth()
  const [page, setPage] = useState<{ page_id: string; page_name: string } | null>(null)
  const [oauth, setOauth] = useState<OAuth | null>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const response = await fetch('/api/messenger/config', { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not load Messenger connection')
      setPage(data.config)
      setOauth(data.oauth)
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not load Messenger connection') }
  }
  useEffect(() => { void load() }, [])

  const complete = async (pageId: string) => {
    const response = await fetch('/api/messenger/oauth/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page_id: pageId }) })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Could not connect Facebook Page')
    setPages([])
    toast.success(`Facebook Page ${data.page_name} connected.`)
    await load()
  }

  const start = async () => {
    if (!oauth?.enabled || !oauth.appId || !oauth.configId || !oauth.graphVersion) return
    setBusy(true)
    try {
      const sdk = await loadFacebookSdk(oauth.appId, oauth.graphVersion)
      // Facebook's SDK crosses the callback through its popup bridge and
      // rejects AsyncFunction callbacks. Keep the SDK callback synchronous;
      // do asynchronous work in a detached task below it.
      sdk.login((result) => {
        const code = result.authResponse?.code
        if (!code) { setBusy(false); toast.message('Facebook sign-in was cancelled.'); return }
        void (async () => {
          try {
            const response = await fetch('/api/messenger/oauth/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
            const data = await response.json()
            if (!response.ok) throw new Error(data.error || 'Could not retrieve Facebook Pages')
            const choices = data.pages as Page[]
            if (choices.length === 1) await complete(choices[0].id)
            else { setPages(choices); setSelected(choices[0]?.id || '') }
          } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not connect Facebook Page') }
          finally { setBusy(false) }
        })()
      }, { config_id: oauth.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {} } })
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not start Facebook sign-in'); setBusy(false) }
  }

  const disconnect = async () => {
    setBusy(true)
    try {
      const response = await fetch('/api/messenger/config', { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not disconnect Messenger')
      setPage(null)
      toast.success('Facebook Page disconnected.')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not disconnect Messenger') }
    finally { setBusy(false) }
  }

  return <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><MessageCircle className="size-5" />Facebook Messenger</CardTitle>
      <CardDescription>Connect the Facebook Page you use for customer conversations. Sign in to Facebook and select your Page; Atira CRM handles the credentials and webhook subscription.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      {page && <Alert><AlertDescription>Connected to <strong>{page.page_name}</strong>.</AlertDescription></Alert>}
      {canEditSettings && <div className="space-y-3 rounded-lg border p-4">
        <Button onClick={() => void start()} disabled={busy || !oauth?.enabled}>
          {busy ? <Loader2 className="mr-2 size-4 animate-spin" /> : <LogIn className="mr-2 size-4" />}
          {page ? 'Reconnect Facebook Page' : 'Continue with Facebook'}
        </Button>
        {!oauth?.enabled && <p role="status" className="text-sm text-amber-600">Facebook Login for Business is not enabled for Messenger yet. The Atira CRM administrator must finish its Meta app configuration and permission review.</p>}
        {pages.length > 1 && <div className="space-y-2"><label className="text-sm font-medium" htmlFor="messenger-page">Choose a Facebook Page</label><select id="messenger-page" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={selected} onChange={(event) => setSelected(event.target.value)}>{pages.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><Button onClick={() => { setBusy(true); void complete(selected).catch(error => toast.error(error instanceof Error ? error.message : 'Could not connect Page')).finally(() => setBusy(false)) }} disabled={busy || !selected}>Connect selected Page</Button></div>}
        {page && <Button variant="outline" onClick={() => void disconnect()} disabled={busy}><Trash2 className="mr-2 size-4" />Disconnect</Button>}
      </div>}
    </CardContent>
  </Card>
}
