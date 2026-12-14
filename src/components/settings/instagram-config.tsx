'use client'

import { useEffect, useState } from 'react'
import { Camera, Loader2, Trash2, LogIn } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { useAuth } from '@/hooks/use-auth'

type Config = { instagram_account_id: string; username: string | null; status: string }
type OAuthSettings = { enabled: boolean; appId?: string; configId?: string; graphVersion?: string }
type InstagramAccount = { id: string; username?: string }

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
    script.src = 'https://connect.facebook.net/en_US/sdk.js'; script.async = true; script.defer = true
    script.onerror = () => reject(new Error('Could not load Meta sign-in. Check content blockers and try again.'))
    document.body.appendChild(script)
  })
}

export function InstagramConfig() {
  const { canEditSettings } = useAuth()
  const [config, setConfig] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [oauth, setOauth] = useState<OAuthSettings | null>(null)
  const [accounts, setAccounts] = useState<InstagramAccount[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState('')

  const load = async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/instagram/config')
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || 'Could not load Instagram settings')
      setConfig(data.config)
      setOauth(data.oauth || { enabled: false })
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not load Instagram settings') }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])

  const completeOAuth = async (instagram_account_id: string) => {
    const response = await fetch('/api/instagram/oauth/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ instagram_account_id }) })
    const data = await response.json()
    if (!response.ok) throw new Error(data.error || 'Could not connect Instagram')
    setConfig({ instagram_account_id, username: data.username || null, status: 'connected' })
    setAccounts([])
    toast.success('Instagram account connected to Atira CRM.')
  }

  const startOAuth = async () => {
    if (!oauth?.appId || !oauth.configId || !oauth.graphVersion) return
    setSaving(true)
    try {
      const fb = await loadFacebookSdk(oauth.appId, oauth.graphVersion)
      // Facebook's SDK passes this callback through its popup bridge and
      // expects a plain function. Do the async API calls in a detached task.
      fb.login((result) => {
        const code = result.authResponse?.code
        if (!code) { setSaving(false); toast.message('Meta sign-in was cancelled.'); return }
        void (async () => {
          try {
            const response = await fetch('/api/instagram/oauth/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) })
            const data = await response.json()
            if (!response.ok) throw new Error(data.error || 'Could not retrieve Instagram accounts')
            const choices = data.accounts as InstagramAccount[]
            if (choices.length === 1) await completeOAuth(choices[0].id)
            else { setAccounts(choices); setSelectedAccountId(choices[0]?.id || '') }
          } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not connect Instagram') }
          finally { setSaving(false) }
        })()
      }, { config_id: oauth.configId, response_type: 'code', override_default_response_type: true, extras: { setup: {}, sessionInfoVersion: '3' } })
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not start Meta sign-in'); setSaving(false) }
  }

  const disconnect = async () => {
    setSaving(true)
    try {
      const response = await fetch('/api/instagram/config', { method: 'DELETE' })
      if (!response.ok) throw new Error('Could not disconnect Instagram')
      setConfig(null); toast.success('Instagram disconnected')
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not disconnect Instagram') }
    finally { setSaving(false) }
  }

  return <Card>
    <CardHeader>
      <CardTitle className="flex items-center gap-2"><Camera className="size-5" />Instagram Direct</CardTitle>
      <CardDescription>Connect an Instagram Professional account to receive and reply to direct messages in the shared inbox.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5">
      {loading ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : <>
        {config && <Alert><AlertDescription>Instagram <strong>@{config.username || config.instagram_account_id}</strong> is connected to this workspace.</AlertDescription></Alert>}
        {canEditSettings && <div className="space-y-3 rounded-lg border p-4"><div><p className="font-medium">{config ? 'Reconnect with Facebook' : 'Connect with Facebook'}</p><p className="text-sm text-muted-foreground">Sign in to Facebook, choose the business and Instagram Professional account, then approve Atira CRM’s requested access. No IDs or access tokens to copy.</p></div><Button onClick={() => void startOAuth()} disabled={saving || !oauth?.enabled}>{saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : <LogIn className="mr-2 size-4" />}{config ? 'Reconnect Instagram' : 'Continue with Facebook'}</Button>{!oauth?.enabled && <p role="status" className="text-sm text-amber-600">Facebook connection is being configured by the Atira CRM administrator.</p>}{accounts.length > 1 && <div className="space-y-2"><p className="text-sm font-medium">Choose an Instagram account</p><select aria-label="Choose an Instagram account" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={selectedAccountId} onChange={e => setSelectedAccountId(e.target.value)}>{accounts.map(account => <option key={account.id} value={account.id}>@{account.username || account.id}</option>)}</select><Button onClick={() => { setSaving(true); void completeOAuth(selectedAccountId).catch(error => toast.error(error instanceof Error ? error.message : 'Could not connect Instagram')).finally(() => setSaving(false)) }} disabled={saving || !selectedAccountId}>Connect selected account</Button></div>}{config && <Button variant="outline" onClick={disconnect} disabled={saving}><Trash2 className="mr-2 size-4" />Disconnect</Button>}</div>}
      </>}
    </CardContent>
  </Card>
}
