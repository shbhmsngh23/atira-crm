import { it, expect, vi, afterEach } from 'vitest';
import {
  parseDay,
  readAnalytics,
  collectCampaignMetrics,
} from './template-analytics';
vi.mock('./encryption', () => ({ decrypt: () => 'fixture' }));
vi.mock('@/lib/billing/server', () => ({
  loadBillingState: async () => ({ usable: true }),
}));
const job = {
  workspace: 'a',
  template: '99999999999999999',
  waba: '123',
  day: '2026-10-01',
  lease: 'lease',
};
const start = Date.parse(job.day + 'T00:00:00Z') / 1000;
const point = {
  start,
  end: start + 86400,
  template_id: job.template,
  sent: 50,
  delivered: 40,
  cost: [
    { type: 'cost_per_delivered', value: 2 },
    { type: 'amount_spent', value: 80 },
  ],
  clicked: [{ type: 'url_button', count: 2, button_content: 'Shop' }],
};
const wrap = (p: unknown) => ({
  data: [{ granularity: 'DAILY', product_type: 'cloud_api', data_points: [p] }],
});
afterEach(() => vi.unstubAllGlobals());
it('requests the exact Meta template ID without rounding or sending a token in the URL', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        id: '123',
        currency: 'INR',
        is_enabled_for_insights: true,
      })
    )
    .mockResolvedValueOnce(Response.json(wrap(point)));
  vi.stubGlobal('fetch', fetcher);
  expect(await readAnalytics(job, 'fixture')).toMatchObject({
    amount: 80,
    clicks: [{ type: 'url_button', count: 2, label: 'Shop' }],
  });
  const [url, init] = fetcher.mock.calls[1];
  expect(new URL(url).searchParams.get('template_ids')).toBe(
    '[' + job.template + ']'
  );
  expect(url).not.toContain('fixture');
  expect(init.headers.Authorization).toBe('Bearer fixture');
  expect(init.redirect).toBe('error');
});
it('never enables disabled insights or follows another origin', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ id: '123', is_enabled_for_insights: false })
    );
  vi.stubGlobal('fetch', fetcher);
  await expect(readAnalytics(job, 'fixture')).rejects.toThrow('disabled');
  await expect(
    readAnalytics({ ...job, waba: '123/other' }, 'fixture')
  ).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('rejects incomplete, wrong or invalid daily data and preserves missing metrics', () => {
  for (const change of [
    { template_id: '123' },
    { end: start + 1 },
    { sent: -1 },
    { clicked: [{ count: -1 }] },
  ])
    expect(
      parseDay(wrap({ ...point, ...change }), job.template, start, 'INR')
    ).toBeNull();
  expect(
    parseDay(
      wrap({ ...point, cost: [], clicked: undefined }),
      job.template,
      start,
      'INR'
    )
  ).toMatchObject({ amount: null, clicks: null });
});
it('retains only a safe issue code and uses the exact lease when permissions expire', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: 190, message: 'secret' } },
          { status: 400 }
        )
      )
  );
  const q = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: async () => ({ data: { access_token: 'cipher' } }),
    update: vi.fn().mockReturnThis(),
  };
  await collectCampaignMetrics({
    rpc: async () => ({ data: [job] }),
    from: () => q,
  } as never);
  expect(q.update).toHaveBeenCalledWith(
    expect.objectContaining({ issue: 'permission', lease: null })
  );
  expect(JSON.stringify(q.update.mock.calls)).not.toContain('secret');
  expect(q.eq).toHaveBeenCalledWith('lease', 'lease');
  expect(q.eq).toHaveBeenCalledWith('account_id', 'a');
});
