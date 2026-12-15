import { routerPrefix, routerModels, viaRouter } from '@/lib/ai/router'
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults'
import type { AiProvider } from '@/lib/ai/types'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Selection = { provider: AiProvider; model: string; api_key: string }

export function AiModelPicker({ value, change, id }: {
  value: Selection
  change: (selection: Selection) => void
  id: string
}) {
  const router = viaRouter(value.model)
  const style = 'border-input bg-background h-9 w-full rounded-md border px-3 text-sm'
  const model = router ? value.model.slice(routerPrefix.length) : value.model
  return <>
    <div className="space-y-2">
      <Label htmlFor={id + '-provider'}>Model provider</Label>
      <select className={style} id={id + '-provider'} value={router ? 'openrouter' : value.provider}
        onChange={event => {
          const selected = event.target.value
          const provider = selected === 'openrouter' ? 'openai' : selected as AiProvider
          change({ provider, api_key: '', model: selected === 'openrouter'
            ? routerPrefix + routerModels[0] : AI_PROVIDER_DEFAULT_MODEL[provider] })
        }}>
        <option value="openrouter">OpenRouter</option>
        <option value="openai">OpenAI</option>
        <option value="anthropic">Anthropic / Claude</option>
        <option value="gemini">Google Gemini</option>
      </select>
    </div>
    <div className="space-y-2">
      <Label htmlFor={id + '-model'}>Model ID</Label>
      <Input id={id + '-model'} value={model} list={router ? id + '-models' : undefined}
        onChange={event => change({ ...value, model: (router ? routerPrefix : '') + event.target.value.trim() })} />
      {router && <>
        <datalist id={id + '-models'}>{routerModels.map(m => <option key={m} value={m} />)}</datalist>
        <select aria-label="OpenRouter presets" className={style} value={routerModels.includes(model) ? model : ''}
          onChange={event => change({ ...value, model: routerPrefix + event.target.value })}>
          <option value="">Custom model</option>
          {routerModels.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
        <a className="text-xs underline" target="_blank" rel="noreferrer" href="https://openrouter.ai/settings/keys">Create an OpenRouter API key</a>
      </>}
    </div>
  </>
}
