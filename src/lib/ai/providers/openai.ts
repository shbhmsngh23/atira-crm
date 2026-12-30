import { viaRouter, routerPrefix } from '../router'
import { AiError, type ProviderResult } from '../types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
} from './shared'

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

interface OpenAiResponse {
  choices?: { message?: { content?: string } }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

/**
 * Call OpenAI's Chat Completions endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`).
 */
export async function generateOpenAi(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs } = args

  const router = viaRouter(model)
  const id = router ? model.slice(routerPrefix.length) : model
  if (router && !/^[a-z0-9._-]+\/[a-z0-9._:-]+$/i.test(id)) {
    throw new AiError('Enter an OpenRouter model ID such as openai/gpt-oss-120b.', { code: 'provider_error' })
  }
  // A server-defined list keeps model selection separate from operator approval
  // of inference processors. An empty enforced list must never route by default.
  const policy = router ? process.env.ATIRA_OPENROUTER_PROCESSORS : undefined
  const processors = policy?.split(',').map(value => value.trim())
  if (processors && processors.some(name => !/^[a-z0-9][a-z0-9._/-]{0,100}$/i.test(name))) {
    throw new AiError('No valid inference processor is configured.', { code: 'provider_error' })
  }
  let res: Response
  try {
    res = await fetch(router ? 'https://openrouter.ai/api/v1/chat/completions' : OPENAI_URL, {
      redirect: 'error',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: id,
        ...(processors ? { provider: {
          only: processors, allow_fallbacks: false, data_collection: 'deny', zdr: true,
        } } : {}),
        messages: [
          { role: 'system', content: systemPrompt },
          ...mergeConsecutive(messages),
        ],
        ...(router ? { max_tokens: MAX_OUTPUT_TOKENS, reasoning: { exclude: true } }
            : { max_completion_tokens: MAX_OUTPUT_TOKENS }),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError(router ? 'OpenRouter' : 'OpenAI', res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  const text = data?.choices?.[0]?.message?.content
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AiError('The model returned an empty response.', {
      code: 'empty_response',
    })
  }
  const usage = normalizeUsage({
    prompt: data?.usage?.prompt_tokens,
    completion: data?.usage?.completion_tokens,
    total: data?.usage?.total_tokens,
  })
  return { text, usage }
}
