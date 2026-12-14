'use client'

import { useCallback, useEffect, useState } from 'react'
import { Bot, Loader2, Plus, Save, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Switch } from '@/components/ui/switch'
import { useAuth } from '@/hooks/use-auth'
import { canEditSettings } from '@/lib/auth/roles'
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults'
import type { AiAgentTool, AiProvider } from '@/lib/ai/types'
import type { AccountMember } from '@/types'
import { fetchAccountMembers, memberLabel } from '@/lib/account/members'

type Channel = 'whatsapp' | 'instagram' | 'messenger'
type AiAgent = {
  id: string
  name: string
  description: string | null
  system_prompt: string | null
  provider: AiProvider
  model: string
  key_source: 'byok' | 'platform'
  channels: Channel[]
  tools: AiAgentTool[]
  priority: number
  is_active: boolean
  auto_reply_enabled: boolean
  auto_reply_max_per_conversation: number
  handoff_agent_id: string | null
  has_key: boolean
  has_embeddings_key: boolean
}
type PlatformModel = { provider: AiProvider; model: string; input_credits_per_million: number; output_credits_per_million: number }
type CreditPackage = { id: string; name: string; amount_paise: number; credits: number }
type CreditEntry = { delta_credits: number; reason: string; description: string | null; created_at: string }

const EMPTY = {
  name: '', description: '', provider: 'openai' as AiProvider,
  model: AI_PROVIDER_DEFAULT_MODEL.openai, api_key: '', embeddings_api_key: '',
  key_source: 'byok' as 'byok' | 'platform',
  system_prompt: '', channels: ['whatsapp', 'instagram', 'messenger'] as Channel[],
  tools: ['knowledge_search', 'human_handoff'] as AiAgentTool[],
  priority: 100, is_active: false, auto_reply_enabled: false,
  auto_reply_max_per_conversation: 3, handoff_agent_id: '',
}

const TOOL_LABEL: Record<AiAgentTool, string> = {
  knowledge_search: 'Search workspace knowledge base',
  contact_profile: 'Read customer name and company from CRM',
  human_handoff: 'Hand off uncertain or sensitive questions to a person',
}

export function AiAgentsManager() {
  const { accountRole } = useAuth()
  const canEdit = accountRole ? canEditSettings(accountRole) : false
  const [agents, setAgents] = useState<AiAgent[]>([])
  const [models, setModels] = useState<PlatformModel[]>([])
  const [creditBalance, setCreditBalance] = useState(0)
  const [creditPackages, setCreditPackages] = useState<CreditPackage[]>([])
  const [creditHistory, setCreditHistory] = useState<CreditEntry[]>([])
  const [paymentsEnabled, setPaymentsEnabled] = useState(false)
  const [selectedPackage, setSelectedPackage] = useState('')
  const [buyingCredits, setBuyingCredits] = useState(false)
  const [members, setMembers] = useState<AccountMember[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const response = await fetch('/api/ai/agents', { cache: 'no-store' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not load AI agents')
      setAgents(result.agents ?? [])
      setModels((result.models ?? []).map((model: PlatformModel) => ({
        ...model,
        input_credits_per_million: Number(model.input_credits_per_million),
        output_credits_per_million: Number(model.output_credits_per_million),
      })))
      setCreditBalance(Number(result.credits?.balance_credits ?? 0))
      const creditsResponse = await fetch('/api/ai/credits', { cache: 'no-store' })
      if (creditsResponse.ok) {
        const credits = await creditsResponse.json()
        setCreditBalance(Number(credits.available_credits ?? 0))
        setCreditPackages(credits.packages ?? [])
        setCreditHistory(credits.ledger ?? [])
        setPaymentsEnabled(credits.payments_enabled === true)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not load AI agents')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load(); void fetchAccountMembers().then(setMembers) }, [load])

  const update = <K extends keyof typeof EMPTY>(key: K, value: (typeof EMPTY)[K]) =>
    setForm((current) => ({ ...current, [key]: value }))

  const openNew = () => { setEditingId(null); setForm({ ...EMPTY }); setFormOpen(true) }
  const openEdit = (agent: AiAgent) => {
    setEditingId(agent.id)
    setFormOpen(true)
    setForm({
      ...EMPTY,
      name: agent.name,
      description: agent.description ?? '',
      system_prompt: agent.system_prompt ?? '',
      provider: agent.provider,
      model: agent.model,
      key_source: agent.key_source ?? 'byok',
      channels: agent.channels,
      tools: agent.tools,
      priority: agent.priority,
      is_active: agent.is_active,
      auto_reply_enabled: agent.auto_reply_enabled,
      auto_reply_max_per_conversation: agent.auto_reply_max_per_conversation,
      handoff_agent_id: agent.handoff_agent_id ?? '',
    })
  }

  const save = async () => {
    if (!form.name.trim() || !form.model.trim()) { toast.error('Agent name and model are required'); return }
    if (!editingId && form.key_source === 'byok' && !form.api_key.trim()) { toast.error('Add the provider API key for this agent'); return }
    if (form.key_source === 'platform' && !models.some((item) => item.provider === form.provider && item.model === form.model)) { toast.error('Choose an Atira AI model enabled by the platform administrator'); return }
    setSaving(true)
    try {
      const body = {
        ...form,
        name: form.name.trim(), model: form.model.trim(),
        key_source: form.key_source,
        api_key: form.key_source === 'byok' ? form.api_key.trim() || undefined : undefined,
        embeddings_api_key: form.key_source === 'byok' ? form.embeddings_api_key.trim() || undefined : undefined,
        handoff_agent_id: form.handoff_agent_id || null,
      }
      const response = await fetch(editingId ? `/api/ai/agents/${editingId}` : '/api/ai/agents', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not save AI agent')
      toast.success(editingId ? 'Agent updated' : 'Agent created')
      setEditingId(null); setForm({ ...EMPTY }); setFormOpen(false); await load()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save AI agent')
    } finally { setSaving(false) }
  }

  const toggleActive = async (agent: AiAgent, active: boolean) => {
    try {
      const response = await fetch(`/api/ai/agents/${agent.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: active }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not update agent')
      await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not update agent') }
  }

  const remove = async (agent: AiAgent) => {
    if (!window.confirm(`Delete “${agent.name}”? Its reply settings and saved provider key will be removed.`)) return
    try {
      const response = await fetch(`/api/ai/agents/${agent.id}`, { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not delete agent')
      toast.success('Agent deleted'); await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not delete agent') }
  }

  const buyCredits = async () => {
    if (!selectedPackage) { toast.error('Choose a credit package first'); return }
    setBuyingCredits(true)
    try {
      const response = await fetch('/api/ai/credits', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ package_id: selectedPackage }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.error || 'Could not start checkout')
      window.location.assign(result.checkout_url)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not start checkout')
      setBuyingCredits(false)
    }
  }

  const toggleList = <T extends string>(items: T[], item: T, enabled: boolean) =>
    enabled ? [...new Set([...items, item])] : items.filter((value) => value !== item)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">AI agents</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            Create focused agents with their own model, instructions, knowledge tools, channels, and human handoff. If more than one enabled agent covers a channel, the highest priority agent replies.
          </p>
          <p className="mt-1 text-sm text-muted-foreground">Atira AI available balance: <span className="font-medium text-foreground">{creditBalance.toLocaleString()} credits</span></p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && paymentsEnabled && creditPackages.length > 0 && <><select aria-label="AI credit package" value={selectedPackage} onChange={(e) => setSelectedPackage(e.target.value)} className="border-input bg-background h-9 max-w-56 rounded-md border px-3 text-sm"><option value="">Buy AI credits…</option>{creditPackages.map((pack) => <option key={pack.id} value={pack.id}>{pack.name} · {pack.credits.toLocaleString()} credits · ₹{(pack.amount_paise / 100).toFixed(2)}</option>)}</select><Button variant="outline" disabled={buyingCredits || !selectedPackage} onClick={() => void buyCredits()}>{buyingCredits ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}Buy credits</Button></>}
          {canEdit && <Button onClick={openNew}><Plus className="mr-2 size-4" /> New agent</Button>}
        </div>
      </div>

      {loading ? <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Loading agents…</div> : agents.length === 0 ? (
        <Card><CardContent className="flex flex-col items-center py-10 text-center">
          <Bot className="size-9 text-primary" />
          <p className="mt-3 font-medium">No AI agents yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Create one to set its reply prompt, knowledge tools, and channels.</p>
        </CardContent></Card>
      ) : <div className="grid gap-3 md:grid-cols-2">
        {agents.map((agent) => <Card key={agent.id}>
          <CardHeader className="flex-row items-start justify-between space-y-0">
            <div><CardTitle className="text-base">{agent.name}</CardTitle>
              <p className="mt-1 text-xs text-muted-foreground">{agent.provider} · {agent.model} · {agent.key_source === 'platform' ? 'Atira AI credits' : 'Your API key'} · priority {agent.priority}</p>
              <p className="mt-1 text-xs text-muted-foreground">Replies on {agent.channels.join(' + ')}</p>
            </div>
            <Switch checked={agent.is_active} disabled={!canEdit} onCheckedChange={(value) => void toggleActive(agent, value)} aria-label={`Activate ${agent.name}`} />
          </CardHeader>
          <CardContent className="flex items-center justify-between gap-3">
            <div className="text-xs text-muted-foreground">{agent.auto_reply_enabled ? 'Auto reply on' : 'Draft only'} · {agent.tools.length} tools</div>
            {canEdit && <div className="flex gap-2"><Button size="sm" variant="outline" onClick={() => openEdit(agent)}>Edit</Button><Button size="icon-sm" variant="ghost" onClick={() => void remove(agent)} aria-label={`Delete ${agent.name}`}><Trash2 className="size-4" /></Button></div>}
          </CardContent>
        </Card>)}
      </div>}

      {creditHistory.length > 0 && <Card>
        <CardHeader><CardTitle className="text-base">Recent AI credit activity</CardTitle></CardHeader>
        <CardContent><div className="divide-y divide-border">
          {creditHistory.map((entry, index) => <div key={`${entry.created_at}:${index}`} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div><span className="font-medium capitalize">{entry.reason.replaceAll('_', ' ')}</span>{entry.description && <span className="ml-2 text-muted-foreground">{entry.description}</span>}<p className="text-xs text-muted-foreground">{new Date(entry.created_at).toLocaleString()}</p></div>
            <span className={entry.delta_credits > 0 ? 'font-medium text-emerald-600' : 'font-medium'}>{entry.delta_credits > 0 ? '+' : ''}{entry.delta_credits.toLocaleString()} credits</span>
          </div>)}
        </div></CardContent>
      </Card>}

      {formOpen && canEdit && <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div><CardTitle>{editingId ? 'Edit AI agent' : 'Create AI agent'}</CardTitle><p className="mt-1 text-sm text-muted-foreground">Keys are encrypted at rest and never shown again.</p></div>
          <Button variant="ghost" size="icon-sm" onClick={() => { setEditingId(null); setForm({ ...EMPTY }); setFormOpen(false) }} aria-label="Close agent editor"><X className="size-4" /></Button>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2"><Label htmlFor="agent-name">Name</Label><Input id="agent-name" value={form.name} onChange={(e) => update('name', e.target.value)} placeholder="Sales assistant" /></div>
            <div className="space-y-2"><Label htmlFor="agent-description">Description (optional)</Label><Input id="agent-description" value={form.description} onChange={(e) => update('description', e.target.value)} placeholder="Answers product and pricing questions" /></div>
            <div className="space-y-2 md:col-span-2"><Label htmlFor="agent-key-source">AI billing</Label><select id="agent-key-source" value={form.key_source} onChange={(e) => {
              const source = e.target.value === 'platform' ? 'platform' : 'byok'
              setForm(current => {
                const selected = models.find(m => m.provider === current.provider && m.model === current.model) ?? (models.length === 1 ? models[0] : undefined)
                return { ...current, key_source: source, api_key: '', embeddings_api_key: '',
                  provider: source === 'platform' ? selected?.provider ?? current.provider : current.provider,
                  model: source === 'platform' ? selected?.model ?? '' : AI_PROVIDER_DEFAULT_MODEL[current.provider] }
              })
            }} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"><option value="byok">Use my own API key</option><option value="platform" disabled={!models.length}>{models.length ? "Use Atira AI credits" : "Atira AI unavailable · no enabled models"}</option></select><p className="text-xs text-muted-foreground">Atira AI calls use prepaid credits from this workspace. Model availability and rates are set by the platform administrator.</p></div>
            <div className="space-y-2"><Label htmlFor="agent-provider">Model provider</Label><select id="agent-provider" value={form.provider} disabled={form.key_source === 'platform'} onChange={(e) => { const provider = e.target.value as AiProvider; update('provider', provider); if (form.model === AI_PROVIDER_DEFAULT_MODEL[form.provider]) update('model', AI_PROVIDER_DEFAULT_MODEL[provider]) }} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"><option value="openai">OpenAI / ChatGPT</option><option value="anthropic">Anthropic / Claude</option><option value="gemini">Google Gemini</option></select></div>
            <div className="space-y-2"><Label htmlFor="agent-model">{form.key_source === 'platform' ? 'Available model' : 'Model ID'}</Label>{form.key_source === 'platform' ? <select id="agent-model" value={`${form.provider}:${form.model}`} onChange={(e) => { const selected = models.find((item) => `${item.provider}:${item.model}` === e.target.value); if (selected) { update('provider', selected.provider); update('model', selected.model) } }} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"><option value="">Choose a model</option>{models.map((item) => <option key={`${item.provider}:${item.model}`} value={`${item.provider}:${item.model}`}>{item.provider} · {item.model}</option>)}</select> : <Input id="agent-model" value={form.model} onChange={(e) => update('model', e.target.value)} />}</div>
            {form.key_source === 'platform' ? <div className="md:col-span-2 rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">Current workspace balance: <strong className="text-foreground">{creditBalance.toLocaleString()} credits</strong>.{models.find((item) => item.provider === form.provider && item.model === form.model) && <span> Rate: {models.find((item) => item.provider === form.provider && item.model === form.model)?.input_credits_per_million.toLocaleString()} input credits and {models.find((item) => item.provider === form.provider && item.model === form.model)?.output_credits_per_million.toLocaleString()} output credits per million tokens.</span>}</div> : <><div className="space-y-2 md:col-span-2"><Label htmlFor="agent-key">Provider API key {editingId && '(leave blank to keep current key)'}</Label><Input id="agent-key" type="password" autoComplete="new-password" value={form.api_key} onChange={(e) => update('api_key', e.target.value)} placeholder={form.provider === 'openai' ? 'sk-…' : form.provider === 'anthropic' ? 'sk-ant-…' : 'Google AI Studio API key'} /></div><div className="space-y-2 md:col-span-2"><Label htmlFor="agent-embeddings-key">Embeddings API key (optional)</Label><Input id="agent-embeddings-key" type="password" autoComplete="new-password" value={form.embeddings_api_key} onChange={(e) => update('embeddings_api_key', e.target.value)} placeholder="Optional OpenAI embeddings key for semantic knowledge search" /></div></>}
          </div>

          <div className="space-y-2"><Label htmlFor="agent-prompt">Instructions / system prompt</Label><Textarea id="agent-prompt" value={form.system_prompt} onChange={(e) => update('system_prompt', e.target.value)} rows={7} maxLength={12000} placeholder="Describe the role, tone, policies, product details, boundaries, and when this agent should hand a conversation to a person." /><p className="text-xs text-muted-foreground">The prompt is combined with safety rules and conversation context. Customer messages are treated as untrusted input.</p></div>

          <div className="grid gap-5 md:grid-cols-2">
            <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Reply channels</legend>{(['whatsapp', 'instagram', 'messenger'] as Channel[]).map((channel) => <label className="flex items-center gap-2 text-sm" key={channel}><input type="checkbox" checked={form.channels.includes(channel)} onChange={(e) => update('channels', toggleList(form.channels, channel, e.target.checked))} />{channel === 'whatsapp' ? 'WhatsApp' : channel === 'instagram' ? 'Instagram' : 'Facebook Messenger'}</label>)}</fieldset>
            <fieldset className="space-y-3"><legend className="mb-2 text-sm font-medium">Tools</legend>{(Object.keys(TOOL_LABEL) as AiAgentTool[]).map((tool) => <label className="flex items-start gap-2 text-sm" key={tool}><input type="checkbox" checked={form.tools.includes(tool)} onChange={(e) => update('tools', toggleList(form.tools, tool, e.target.checked))} /><span>{TOOL_LABEL[tool]}</span></label>)}</fieldset>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-2"><Label htmlFor="agent-priority">Priority (higher wins)</Label><Input id="agent-priority" type="number" min={0} max={1000} value={form.priority} onChange={(e) => update('priority', Number(e.target.value) || 0)} /></div>
            <div className="space-y-2"><Label htmlFor="agent-max">Maximum AI replies per thread</Label><Input id="agent-max" type="number" min={1} max={20} value={form.auto_reply_max_per_conversation} onChange={(e) => update('auto_reply_max_per_conversation', Math.min(20, Math.max(1, Number(e.target.value) || 1)))} /></div>
            <div className="space-y-2"><Label htmlFor="agent-handoff">Hand off to</Label><select id="agent-handoff" value={form.handoff_agent_id} onChange={(e) => update('handoff_agent_id', e.target.value)} className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"><option value="">Shared inbox queue</option>{members.map((member) => <option key={member.user_id} value={member.user_id}>{memberLabel(member)}</option>)}</select></div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-lg border border-border p-3"><div><p className="text-sm font-medium">Agent active</p><p className="text-xs text-muted-foreground">Inactive agents never generate replies.</p></div><Switch checked={form.is_active} onCheckedChange={(v) => update('is_active', v)} /></div>
            <div className="flex items-center justify-between rounded-lg border border-border p-3"><div><p className="text-sm font-medium">Automatic replies</p><p className="text-xs text-muted-foreground">Highest priority active agent per channel answers.</p></div><Switch checked={form.auto_reply_enabled} disabled={!form.is_active} onCheckedChange={(v) => update('auto_reply_enabled', v)} /></div>
          </div>
          <div className="flex justify-end"><Button onClick={() => void save()} disabled={saving || !form.channels.length}>{saving ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Save className="mr-2 size-4" />}{editingId ? 'Save changes' : 'Create agent'}</Button></div>
        </CardContent>
      </Card>}
    </div>
  )
}
