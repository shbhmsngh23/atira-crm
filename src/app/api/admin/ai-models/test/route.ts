import { NextResponse, type NextRequest } from 'next/server'
import { requirePlatformAdmin } from '@/lib/admin/auth'
import { isAllowedAppOrigin } from '@/lib/backend/origin'
import { toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { decrypt } from '@/lib/whatsapp/encryption'
import { buildSystemPrompt } from '@/lib/ai/defaults'
import { generateReply } from '@/lib/ai/generate'
import { AiError } from '@/lib/ai/types'

export async function POST(request: NextRequest) {
  try {
    const actor = await requirePlatformAdmin()
    if (!request.headers.get('origin') || !isAllowedAppOrigin(request))
      return NextResponse.json({ error: 'Invalid origin' }, { status: 403 })
    const limit = await checkRateLimit('admin-model-test:' + actor.userId, { limit: 3, windowMs: 60000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    if (!['openai', 'anthropic', 'gemini'].includes(body?.provider) ||
        typeof body?.model !== 'string' || !body.model.trim() || body.model.length > 120)
      return NextResponse.json({ error: 'Select a saved model.' }, { status: 400 })
    const { data, error } = await supabaseAdmin().from('ai_platform_models')
      .select('api_key,provider,model').eq('provider', body.provider).eq('model', body.model).maybeSingle()
    if (error || !data?.api_key)
      return NextResponse.json({ error: 'Saved model unavailable.' }, { status: 404 })
    const result = await generateReply({
      config: { provider: data.provider, model: data.model, apiKey: decrypt(data.api_key),
        systemPrompt: null, isActive: true, autoReplyEnabled: false, autoReplyMaxPerConversation: 1,
        handoffAgentId: null, embeddingsApiKey: null },
      systemPrompt: buildSystemPrompt({ mode: 'auto_reply', userPrompt: 'You work at a demo store. We open at 10 AM every day.' }),
      messages: [{ role: 'user', content: 'What time do you open tomorrow?' }],
    })
    return NextResponse.json({ reply: result.text.slice(0, 500), handoff: result.handoff, tokens: result.usage?.totalTokens ?? null },
      { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    if (err instanceof AiError) return NextResponse.json({ error: 'Test failed (' + err.code + '). Check provider access and balance.' }, { status: 502 })
    return toErrorResponse(err)
  }
}
