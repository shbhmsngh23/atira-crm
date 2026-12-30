import { it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { POST, GET } from './route';
const h = vi.hoisted(() => ({
  auth: vi.fn(),
  feature: vi.fn(),
  config: vi.fn(),
  update: vi.fn(),
  eq: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/lib/auth/account', () => ({
  requireRole: h.auth,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}));
vi.mock('@/lib/ai/config', () => ({ loadAiAgentForChannel: h.config }));
vi.mock('@/lib/ai/admin-client', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/billing/server', () => ({ requireFeature: h.feature }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: async () => ({ success: true }),
  RATE_LIMITS: { send: {} },
  rateLimitResponse: () => Response.json({}, { status: 429 }),
}));
const params = { params: Promise.resolve({ conversationId: 'thread' }) };
const req = (body: Record<string, unknown>, origin = 'https://example.test') =>
  new NextRequest('https://example.test/api/ai/autoreply/thread', {
    method: 'POST',
    headers: { origin },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.stubEnv('APP_URL', 'https://example.test');
  const query = {
    from: () => query,
    select: () => query,
    order: () => query,
    limit: async () => ({ data: [] }),
    eq: h.eq,
    update: h.update,
    maybeSingle: h.read,
  };
  h.eq.mockReturnValue(query);
  h.update.mockReturnValue(query);
  h.auth.mockResolvedValue({
    supabase: query,
    accountId: 'tenant',
    userId: 'me',
  });
  h.config.mockResolvedValue({
    isActive: true,
    autoReplyEnabled: true,
    agentName: 'Ava',
    apiKey: 'never-export',
  });
  h.read.mockResolvedValue({ data: { channel: 'messenger', ai_revision: 2 } });
});
it('only returns the active agent name for a workspace member', async () => {
  const response = await GET(new NextRequest('https://example.test/'), params);
  expect(h.auth).toHaveBeenCalledWith('agent');
  expect(h.eq).toHaveBeenCalledWith('account_id', 'tenant');
  expect(h.config).toHaveBeenCalledWith({}, 'tenant', 'messenger');
  expect(await response.json()).toEqual({
    history: [],
    agent: 'Ava',
    row: { channel: 'messenger', ai_revision: 2 },
  });
});
it('does not need AI credits or entitlement for takeover and ignores client-specified assignees', async () => {
  const res = await POST(
    req({ action: 'human', revision: 2, assigned_agent_id: 'outsider' }),
    params
  );
  expect(res.status).toBe(200);
  expect(h.feature).not.toHaveBeenCalled();
  expect(h.eq).toHaveBeenCalledWith('ai_revision', 2);
  expect(h.update).toHaveBeenCalledWith(
    expect.objectContaining({
      assigned_agent_id: 'me',
      ai_autoreply_disabled: true,
    })
  );
});
it('rejects cross-origin requests before loading a thread', async () => {
  expect(
    (
      await POST(
        req({ action: 'ai', revision: 2 }, 'https://other.test'),
        params
      )
    ).status
  ).toBe(403);
  expect(h.read).not.toHaveBeenCalled();
});
it('keeps human ownership when no agent can resume', async () => {
  h.config.mockResolvedValueOnce(null);
  expect((await POST(req({ action: 'ai', revision: 2 }), params)).status).toBe(
    409
  );
  expect(h.update).not.toHaveBeenCalled();
});
it('rejects stale revisions, missing threads and concurrent writes', async () => {
  expect(
    (await POST(req({ action: 'resolve', revision: 1 }), params)).status
  ).toBe(409);
  h.read.mockResolvedValueOnce({ data: null });
  expect(
    (await POST(req({ action: 'resolve', revision: 2 }), params)).status
  ).toBe(404);
  expect(h.update).not.toHaveBeenCalled();
  h.read
    .mockResolvedValueOnce({ data: { ai_revision: 2 } })
    .mockResolvedValueOnce({ data: null });
  expect(
    (await POST(req({ action: 'resolve', revision: 2 }), params)).status
  ).toBe(409);
});
