import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { NextResponse, type NextRequest } from 'next/server'
import { requirePlatformAdmin } from '@/lib/admin/auth'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { AiError, type AiProvider } from '@/lib/ai/types'

export async function GET() {
  try {
    await requirePlatformAdmin()
    const { data, error } = await supabaseAdmin().from('ai_platform_models')
      .select('provider, model, is_enabled, input_credits_per_million, output_credits_per_million, api_key, updated_at')
      .order('provider').order('model')
    if (error) throw error
    return NextResponse.json({ models: (data ?? []).map(({ api_key, ...model }) => ({ ...model, has_key: Boolean(api_key) })) })
  } catch (error) { return toErrorResponse(error) }
}

export async function POST(request: NextRequest) {
  try {
    await requirePlatformAdmin()
    if (!isAllowedAppOrigin(request)) return NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    const provider = body.provider as AiProvider
    if (!['openai', 'anthropic', 'gemini'].includes(provider)) return NextResponse.json({ error: 'Choose OpenAI, Claude, or Gemini' }, { status: 400 })
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model || model.length > 120) return NextResponse.json({ error: 'Model ID is required' }, { status: 400 })
    const inputRate = Number(body.input_credits_per_million)
    const outputRate = Number(body.output_credits_per_million)
    if (!Number.isSafeInteger(inputRate) || inputRate < 1 || !Number.isSafeInteger(outputRate) || outputRate < 1) {
      return NextResponse.json({ error: 'Input and output rates must be positive integer credits per million tokens' }, { status: 400 })
    }
    const db = supabaseAdmin()
    const { data: previous, error: readError } = await db.from('ai_platform_models').select('api_key').eq('provider', provider).eq('model', model).maybeSingle()
    if (readError) return NextResponse.json({ error: 'Could not check the saved model. Try again.' }, { status: 503 })
    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    let apiKey = rawKey
    if (!apiKey && previous?.api_key) {
      try { apiKey = decrypt(previous.api_key) }
      catch { return NextResponse.json({ error: 'Stored key could not be decrypted. Re-enter the key.' }, { status: 400 }) }
    }
    if (!apiKey) return NextResponse.json({ error: 'Provider API key is required' }, { status: 400 })
    if (rawKey || !previous) {
      try {
        await validateAiCredentials({
          provider, model, apiKey, systemPrompt: null, isActive: true,
          autoReplyEnabled: false, autoReplyMaxPerConversation: 1,
          handoffAgentId: null, embeddingsApiKey: null,
        })
      } catch (error) {
        if (error instanceof AiError) {
          console.warn('admin-model-validation', error.code)
          const message = error.message.includes('API error (402)')
            ? 'The provider requires more credits. Check the provider balance and key spending limit.'
            : error.message.split(': ')[0]
          return NextResponse.json({ error: message }, { status: 400 })
        }
        return NextResponse.json({ error: 'Could not validate the provider key' }, { status: 400 })
      }
    }
    const encrypted = rawKey ? encrypt(rawKey) : previous!.api_key
    const { error } = await db.from('ai_platform_models').upsert({
      provider,
      model,
      api_key: encrypted,
      is_enabled: body.is_enabled === true,
      input_credits_per_million: inputRate,
      output_credits_per_million: outputRate,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'provider,model' })
    if (error) {
      console.warn('admin-model-write', error.code)
      return NextResponse.json({ error: 'Storage failed. The model settings could not be saved.' }, { status: 503 })
    }
    const { data: saved, error: verifyError } = await db.from('ai_platform_models')
      .select('api_key, is_enabled, input_credits_per_million, output_credits_per_million')
      .eq('provider', provider).eq('model', model).maybeSingle()
    if (verifyError || !saved || saved.api_key !== encrypted || saved.is_enabled !== (body.is_enabled === true) ||
        Number(saved.input_credits_per_million) !== inputRate || Number(saved.output_credits_per_million) !== outputRate) {
      return NextResponse.json({ error: 'Could not confirm the saved settings. Refresh the model list before retrying.' }, { status: 409 })
    }
    return NextResponse.json({ success: true, verified: true })
  } catch (error) { return toErrorResponse(error) }
}
