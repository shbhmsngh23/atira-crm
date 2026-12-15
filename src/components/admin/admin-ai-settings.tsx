'use client'

import { AiModelPicker } from '@/components/ai-model-picker'
import { routerPrefix, viaRouter } from '@/lib/ai/router'
import { useCallback, useEffect, useState } from 'react'
import { Loader2, Save } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { AiProvider } from '@/lib/ai/types'

type ModelRow = {
  provider: AiProvider; model: string; is_enabled: boolean; has_key: boolean
  input_credits_per_million: number; output_credits_per_million: number
}
type PackageRow = { id: string; name: string; amount_paise: number; credits: number; is_active: boolean; sort_order: number }

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
  return data as T
}

export function AdminAiSettings() {
  const [models, setModels] = useState<ModelRow[]>([])
  const [packages, setPackages] = useState<PackageRow[]>([])
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null)
  const [savingModel, setSavingModel] = useState(false)
  const [savingPackage, setSavingPackage] = useState(false)
  const [model, setModel] = useState({ provider: 'openai' as AiProvider, model: routerPrefix + 'openai/gpt-oss-120b', api_key: '', input_credits_per_million: 1000, output_credits_per_million: 3000, is_enabled: false })
  const [pack, setPack] = useState({ name: '', amount_inr: '', credits: '', sort_order: '0' })
  const [editPackageId, setEditPackageId] = useState<string | null>(null)

  const load = useCallback(async (initial = false) => {
    setLoading(true)
    try {
      const [modelData, packageData] = await Promise.all([
        getJson<{ models: ModelRow[] }>('/api/admin/ai-models'),
        getJson<{ packages: PackageRow[] }>('/api/admin/ai-credit-packages'),
      ])
      const rows = modelData.models.map((item) => ({
        ...item,
        input_credits_per_million: Number(item.input_credits_per_million),
        output_credits_per_million: Number(item.output_credits_per_million),
      }))
      setModels(rows)
      if (initial && rows.length) {
        const first = rows.find(row => row.model === routerPrefix + 'openai/gpt-oss-120b') ?? rows[0]
        setModel({ provider: first.provider, model: first.model, api_key: '', is_enabled: first.is_enabled,
          input_credits_per_million: first.input_credits_per_million, output_credits_per_million: first.output_credits_per_million })
      }
      setPackages(packageData.packages.map((item) => ({ ...item, credits: Number(item.credits) })))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load AI administration')
    } finally { setLoading(false) }
  }, [])
  useEffect(() => { void load(true) }, [load])

  const saveModel = async () => {
    setNotice(null)
    setSavingModel(true)
    try {
      const saved = await getJson<{ verified: boolean }>('/api/admin/ai-models', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...model, api_key: model.api_key || undefined }) })
      if (!saved.verified) throw new Error('Save could not be verified. Refresh and check the model list.')
      setNotice({ ok: true, text: model.model.replace(routerPrefix, '') + ' saved and verified. Customer access is ' + (model.is_enabled ? 'on.' : 'off.') })
      setModel((current) => ({ ...current, api_key: '' }))
      const row = { provider: model.provider, model: model.model.trim(), has_key: true, is_enabled: model.is_enabled,
        input_credits_per_million: model.input_credits_per_million, output_credits_per_million: model.output_credits_per_million }
      setModels(current => [row, ...current.filter(item => item.provider !== row.provider || item.model !== row.model)])
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Could not save model' }) }
    finally { setSavingModel(false) }
  }

  const [channel, setChannel] = useState('whatsapp')
  const [phone, setPhone] = useState('')
  async function sandbox() {
    setTesting(true)
    setNotice(null)
    try {
      const data = await getJson<{ balance: number; message: string }>('/api/admin/ai-models/sandbox', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel, ...(channel === 'whatsapp' ? { phone } : { marker: phone }), provider: model.provider, model: model.model.trim() }),
      })
      setNotice({ ok: true, text: 'Balance ' + data.balance + ' credits. Within 15 minutes send this exact message in the selected tester chat · ' + data.message })
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Test setup failed' }) }
    finally { setTesting(false) }
  }

  const [testing, setTesting] = useState(false)
  async function testModel() {
    setNotice(null)
    setTesting(true)
    try {
      const result = await getJson<{ reply: string; handoff: boolean; tokens: number | null }>('/api/admin/ai-models/test', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: model.provider, model: model.model.trim() }),
      })
      if (!result.handoff && !result.reply) throw new Error('No reply received.')
      setNotice({ ok: true, text: (result.handoff ? 'The model requested human help.' : 'Demo reply · ' + result.reply)
        + (result.tokens == null ? '' : ' · ' + result.tokens + ' tokens') })
    } catch (error) { setNotice({ ok: false, text: error instanceof Error ? error.message : 'Test failed' }) }
    finally { setTesting(false) }
  }

  const savePackage = async () => {
    setSavingPackage(true)
    try {
      const amount = Math.round(Number(pack.amount_inr) * 100)
      const credits = Math.floor(Number(pack.credits))
      await getJson('/api/admin/ai-credit-packages', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editPackageId ?? undefined, name: pack.name, amount_paise: amount, credits, sort_order: Number(pack.sort_order), is_active: true }),
      })
      toast.success(editPackageId ? 'Credit package updated' : 'Credit package created')
      setEditPackageId(null); setPack({ name: '', amount_inr: '', credits: '', sort_order: '0' }); await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not save credit package') }
    finally { setSavingPackage(false) }
  }

  const setModelForEdit = (item: ModelRow) => setModel({
    provider: item.provider, model: item.model, api_key: '',
    input_credits_per_million: item.input_credits_per_million,
    output_credits_per_million: item.output_credits_per_million,
    is_enabled: item.is_enabled,
  })

  const togglePackage = async (item: PackageRow) => {
    try {
      await getJson('/api/admin/ai-credit-packages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...item, is_active: !item.is_active }) })
      await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not update package') }
  }

  const selected = models.find(row => row.provider === model.provider && row.model === model.model.trim())
  return <section className="mt-8 space-y-4">
    <div><h2 className="text-xl font-semibold">AI provider and credit billing</h2><p className="mt-1 text-sm text-muted-foreground">Set platform provider keys and customer-facing credit rates. Keys are encrypted at rest. Validate your cost and margin before enabling a model.</p></div>
    {loading ? <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading AI settings…</div> : <div className="grid gap-4 xl:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-base">Platform models</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <fieldset disabled={savingModel || testing} className="space-y-4" onChange={() => setNotice(null)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <AiModelPicker id="platform" value={model} change={selection => {
              const existing = models.find(row => row.provider === selection.provider && row.model === selection.model)
              if (existing) setModelForEdit(existing)
              else setModel({ ...model, ...selection, is_enabled: false })
            }} />
            <div className="space-y-2 sm:col-span-2"><Label htmlFor="platform-key">{viaRouter(model.model) ? 'OpenRouter' : 'Provider'} API key</Label>
              {selected?.has_key && <p className="text-sm text-emerald-700 dark:text-emerald-400">Key saved securely. Leave blank to keep it.</p>}
              <Input id="platform-key" placeholder={selected?.has_key ? 'Enter a replacement key only' : 'Enter API key'} type="password"  autoComplete="new-password" value={model.api_key} onChange={(e) => setModel({ ...model, api_key: e.target.value })} /></div>
            <div className="space-y-2"><Label>Input credits / million tokens</Label><Input type="number" min={1} value={model.input_credits_per_million} onChange={(e) => setModel({ ...model, input_credits_per_million: Number(e.target.value) })} /></div>
            <div className="space-y-2"><Label>Output credits / million tokens</Label><Input type="number" min={1} value={model.output_credits_per_million} onChange={(e) => setModel({ ...model, output_credits_per_million: Number(e.target.value) })} /></div>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border p-3"><div><p className="text-sm font-medium">Model available to customers</p><p className="text-xs text-muted-foreground">Customers can select enabled models using Atira AI credits.</p></div><Switch checked={model.is_enabled} onCheckedChange={(value) => setModel({ ...model, is_enabled: value })} /></div>
          </fieldset>
          <Button type="button" onClick={() => void saveModel()} disabled={savingModel || testing || !model.model.trim()}>{savingModel ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}{savingModel ? 'Checking model…' : 'Save model'}</Button>
          {selected?.has_key && <div className="space-y-2">
            <Button variant="outline" type="button" disabled={testing || savingModel || !!model.api_key} onClick={() => void testModel()}>
              {testing ? 'Testing…' : 'Test saved model'}
            </Button>
            <p className="text-xs text-muted-foreground">Asks when a demo store opens. Expected answer is 10 AM. Uses the saved provider key and may incur a provider charge. No customer message or wallet debit.</p>
          </div>}
          {selected?.is_enabled && <details>
            <summary className="cursor-pointer text-sm font-medium">Restricted channel test</summary>
            <select aria-label="Test channel" className="my-2 rounded-md border p-2" value={channel} onChange={e => { setChannel(e.target.value); setPhone(''); setNotice(null) }}>
              <option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="messenger">Messenger</option>
            </select>
            {channel === 'whatsapp' ? <><p className="my-2 text-xs">For the workspace owner with a Meta test sender. Adds 100 test credits once per workspace. Allows one AI reply in a fresh test conversation with a matching code for 15 minutes. Keep other agents off.</p>
            <Input type="tel" autoComplete="off" aria-label="Tester phone" placeholder="Verified tester with country code" value={phone} onChange={e => setPhone(e.target.value)} />
            </> : <><p className="my-2 text-xs">Send a unique message from the tester first. Enter its first 6 to 40 letters, numbers or spaces. Only the matching thread can trigger a single coded reply within 15 minutes. Uses existing credits.</p>
              <Input aria-label="Tester message prefix" value={phone} onChange={e => setPhone(e.target.value)} /></>}
            <Button type="button" className="mt-2" disabled={!phone || testing || savingModel} onClick={() => void sandbox()}>Start restricted test</Button>
          </details>}
          {notice && <p role={notice.ok ? 'status' : 'alert'} className={notice.ok ? 'text-sm text-foreground' : 'text-sm text-destructive'}>{notice.text}</p>}
          {!models.length && <p className="text-sm text-muted-foreground">No saved models yet. Choose a model, enter the key and click Save model to validate it.</p>}
          <div className="divide-y divide-border border-t border-border">{models.map((item) => <button key={`${item.provider}:${item.model}`} type="button" disabled={savingModel || testing} onClick={() => { setNotice(null); setModelForEdit(item) }} className="flex w-full items-center justify-between gap-3 py-2 text-left text-sm hover:bg-muted/40"><span>{viaRouter(item.model) ? 'OpenRouter' : item.provider} · {item.model.replace(routerPrefix, '')}<span className="ml-2 text-xs text-muted-foreground">{item.has_key ? 'Key saved' : 'Missing key'}</span></span><span className="text-xs text-muted-foreground">{item.is_enabled ? 'Enabled' : 'Disabled'}</span></button>)}</div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">AI credit packages</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2"><Label>Package name</Label><Input value={pack.name} onChange={(e) => setPack({ ...pack, name: e.target.value })} placeholder="Starter credits" /></div>
            <div className="space-y-2"><Label>Price (INR)</Label><Input type="number" min="1" step="0.01" value={pack.amount_inr} onChange={(e) => setPack({ ...pack, amount_inr: e.target.value })} placeholder="499" /></div>
            <div className="space-y-2"><Label>Credits</Label><Input type="number" min="1" step="1" value={pack.credits} onChange={(e) => setPack({ ...pack, credits: e.target.value })} placeholder="100000" /></div>
          </div>
          <Button variant="outline" onClick={() => void savePackage()} disabled={savingPackage || !pack.name || !pack.amount_inr || !pack.credits}>{savingPackage ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}{editPackageId ? 'Update package' : 'Create package'}</Button>
          <div className="divide-y divide-border border-t border-border">{packages.map((item) => <div key={item.id} className="flex items-center justify-between gap-3 py-2 text-sm"><button type="button" onClick={() => { setEditPackageId(item.id); setPack({ name: item.name, amount_inr: String(item.amount_paise / 100), credits: String(item.credits), sort_order: String(item.sort_order) }) }} className="text-left hover:underline">{item.name} · ₹{(item.amount_paise / 100).toFixed(2)} · {item.credits.toLocaleString()} credits</button><div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{item.is_active ? 'Active' : 'Hidden'}</span><Switch checked={item.is_active} onCheckedChange={() => void togglePackage(item)} aria-label={`Toggle ${item.name}`} /></div></div>)}</div>
        </CardContent>
      </Card>
    </div>}
  </section>
}
