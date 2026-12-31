import { it, expect, vi, beforeEach } from 'vitest';
import { POST } from './route';
const h = vi.hoisted(() => ({
  auth: vi.fn(),
  agent: vi.fn(),
  generate: vi.fn(),
  reserve: vi.fn(),
  release: vi.fn(),
  settle: vi.fn(),
  usage: vi.fn(),
  context: vi.fn(),
  knowledge: vi.fn(),
  last: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  toErrorResponse: () => Response.json({}, { status: 500 }),
}));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/ai/config', () => ({ loadAiAgentForChannel: h.agent }));
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: h.context }));
vi.mock('@/lib/ai/knowledge', () => ({ retrieveKnowledge: h.knowledge }));
vi.mock('@/lib/ai/generate', () => ({ generateReply: h.generate }));
vi.mock('@/lib/ai/usage', () => ({ logAiUsage: h.usage }));
vi.mock('@/lib/ai/credits', () => ({
  estimateAiCreditReserve: () => 5,
  calculateAiCredits: () => 2,
  reserveAiCredits: h.reserve,
  releaseAiCredits: h.release,
  settleAiCredits: h.settle,
}));
vi.mock('@/lib/billing/server', () => ({ requireFeature: async () => {} }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  RATE_LIMITS: {},
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));
beforeEach(() => {
  h.last.mockResolvedValue({
    data: { created_at: new Date(Date.now() - 10000).toISOString() },
  });
  const db = {
    from: (name: string) => {
      const chain = {
        eq: () => chain,
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        maybeSingle:
          name === 'messages'
            ? h.last
            : async () => ({ data: { channel: 'instagram', status: 'open' } }),
      };
      return chain;
    },
  };
  h.auth.mockResolvedValue({
    accountId: 'account',
    userId: 'agent',
    supabase: db,
  });
  h.agent.mockResolvedValue({
    keySource: 'platform',
    provider: 'openai',
    model: 'test',
  });
  h.generate.mockResolvedValue({
    text: 'Hello',
    usage: { promptTokens: 10, completionTokens: 4 },
  });
  h.reserve.mockResolvedValue('reservation');
  h.settle.mockResolvedValue(true);
});
const draft = () =>
  POST(
    new Request('https://example.test/api/ai/draft', {
      method: 'POST',
      body: JSON.stringify({
        conversation_id: 'conversation',
        language: 'English',
        text: 'Namaste',
      }),
    })
  );
it('charges for the translated draft without sending contact history or knowledge', async () => {
  expect(await (await draft()).json()).toEqual({ draft: 'Hello' });
  expect(h.context).not.toHaveBeenCalled();
  expect(h.knowledge).not.toHaveBeenCalled();
  expect(h.generate).toHaveBeenCalledWith(
    expect.objectContaining({
      messages: [{ role: 'user', content: 'Namaste' }],
    })
  );
  expect(h.settle).toHaveBeenCalledWith(
    {},
    expect.objectContaining({ credits: 2, reason: 'draft' })
  );
  expect(h.release).not.toHaveBeenCalled();
});
it('leaves the shared wallet untouched for a customer key', async () => {
  h.agent.mockResolvedValueOnce({ keySource: 'byok' });
  expect((await draft()).status).toBe(200);
  expect(h.reserve).not.toHaveBeenCalled();
  expect(h.settle).not.toHaveBeenCalled();
});
it('stops before the provider when the wallet is empty', async () => {
  h.reserve.mockResolvedValueOnce(null);
  expect((await draft()).status).toBe(402);
  expect(h.generate).not.toHaveBeenCalled();
});
it('releases the reservation on a provider failure', async () => {
  h.generate.mockRejectedValueOnce(new Error('offline'));
  expect((await draft()).status).toBe(500);
  expect(h.release).toHaveBeenCalledWith({}, 'reservation');
});
it('blocks AI assistance in the extended manual support window', async () => {
  h.last.mockResolvedValueOnce({
    data: { created_at: new Date(Date.now() - 86400001).toISOString() },
  });
  expect((await draft()).status).toBe(409);
  expect(h.reserve).not.toHaveBeenCalled();
  expect(h.generate).not.toHaveBeenCalled();
});

const assist = (input:object)=>POST(new Request('https://example.test/api/ai/draft',{method:'POST',body:JSON.stringify({conversation_id:'conversation',...input})}))
it('summarizes recent chat without retrieving unrelated documents or using the draft',async()=>{
 h.context.mockResolvedValueOnce([{role:'user',content:'Need support'}])
 expect((await assist({action:'summary',text:'unsent'})).status).toBe(200)
 expect(h.generate).toHaveBeenCalledWith(expect.objectContaining({systemPrompt:expect.stringContaining('private handover'),messages:[{role:'user',content:'Need support'}]}))
 expect(h.knowledge).not.toHaveBeenCalled()
 expect(h.settle).toHaveBeenCalledOnce()
})
it.each(['formal','shorten','warm','polish'])('edits only supplied text for %s',async action=>{
 expect((await assist({action,text:'Hi'})).status).toBe(200)
 expect(h.context).not.toHaveBeenCalled()
 expect(h.knowledge).not.toHaveBeenCalled()
 expect(h.generate).toHaveBeenCalledWith(expect.objectContaining({messages:[{role:'user',content:'Hi'}]}))
})
it('rejects conflicting, unknown and oversized edits before charging',async()=>{
 for(const input of [{action:'summary',language:'Hindi'},{action:'constructor',text:'ok'},{action:'warm',text:'x'.repeat(1501)}])expect((await assist(input)).status).toBe(400)
 expect(h.reserve).not.toHaveBeenCalled()
})
