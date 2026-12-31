import { it, expect, vi, afterEach } from 'vitest';
import { contactRequest, exportContact, targets } from './connectors';
import { inStock, syncStock, reconcile, fullRefund } from './admin';
import { eligibleTemplate, recover } from './jobs';
import type { SupabaseClient } from '@/lib/backend/db-types';
const h = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('@/lib/billing/server', () => ({
  loadBillingState: async () => ({ usable: true }),
}));
vi.mock('@/lib/whatsapp/send-message', () => ({
  sendMessageToConversation: h.send,
}));
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'fixture' }));
afterEach(() => vi.unstubAllGlobals());
const access = { shop: 'test.myshopify.com', token: 'fixture' };
const contact = {
  id: 'uuid',
  name: 'Test Person',
  email: 'test@example.invalid',
  phone: '15550001234',
};
const item = { name: 'Cup', sku: 'blue', variant: '123', quantity: 2 };
const money = { amount: '20.00', currencyCode: 'INR' };
const tx = {
  id: 'transaction',
  gateway: 'gateway',
  status: 'SUCCESS',
  kind: 'CAPTURE',
  maximumRefundableV2: money,
};
const node = {
  id: 'gid://shopify/ProductVariant/123',
  availableForSale: true,
  inventoryQuantity: 3,
};
const order = {
  id: 'gid://shopify/Order/44',
  test: false,
  cancelledAt: null,
  displayFinancialStatus: 'PAID',
  totalPriceSet: { shopMoney: money },
  totalRefundedSet: { shopMoney: { ...money, amount: '0' } },
  lineItems: {
    nodes: [{ quantity: 2, variant: node }],
    pageInfo: { hasNextPage: false },
  },
  transactions: [tx],
  customAttributes: [{ key: 'atira_cart', value: 'cart' }],
};
const template = {
  id: 'id',
  language: 'en',
  name: 'cart',
  category: 'Marketing',
  status: 'APPROVED',
  body_text: 'Resume {{1}} or reply STOP',
};
it('requires a single approved marketing variable and an opt-out', () => {
  expect(eligibleTemplate(template)).toBe(true);
  for (const patch of [
    { status: 'PAUSED' },
    { buttons: [{}] },
    { body_text: 'Buy {{1}}' },
    { body_text: 'STOP {{1}} {{2}}' },
    { category: 'Utility' },
  ])
    expect(eligibleTemplate({ ...template, ...patch })).toBe(false);
});
it('requires exact cart ownership and blocks partial, split and refunded payments', () => {
  expect(() => reconcile(order, 'foreign', [item])).toThrow();
  expect(() => reconcile(order, 'cart', [{ ...item, quantity: 1 }])).toThrow();
  for (const patch of [
    { transactions: [tx, tx] },
    { displayFinancialStatus: 'PENDING' },
    { transactions: [tx, { ...tx, kind: 'REFUND' }] },
    {
      transactions: [
        { ...tx, maximumRefundableV2: { ...money, amount: '10' } },
      ],
    },
  ])
    expect(
      reconcile({ ...order, ...patch }, 'cart', [item]).finance.refundable
    ).toBe(false);
});
it('submits the verified payment amount with an idempotency key and refuses provider errors', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: { refundCreate: { refund: { id: 'ok' }, userErrors: [] } },
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        data: { refundCreate: { refund: null, userErrors: [{}] } },
      })
    );
  vi.stubGlobal('fetch', fetch);
  const verified = reconcile(order, 'cart', [item]);
  await fullRefund(access, '44', 'cart', verified);
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.query).toContain('@idempotent');
  expect(body.variables.key).toBe('cart');
  expect(body.variables.input.transactions[0]).toMatchObject({
    parentId: 'transaction',
    amount: '20.00',
    kind: 'REFUND',
  });
  await expect(fullRefund(access, '44', 'cart', verified)).rejects.toThrow();
});
it('uses Shopify availability, fails closed on missing variants and rejects unsafe domains', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ data: { nodes: [node, null] } }))
  );
  const stock = await syncStock(access, [item, { ...item, variant: '456' }]);
  expect(inStock(stock, [item])).toBe(true);
  expect(inStock(stock, [{ ...item, quantity: 4 }])).toBe(false);
  expect(inStock(stock, [{ ...item, variant: '456' }])).toBe(false);
  await expect(
    syncStock({ ...access, shop: 'test.myshopify.com.evil.invalid' }, [item])
  ).rejects.toThrow();
});
it.each(targets)(
  'sends only mapped fields to %s and blocks redirects',
  async (target) => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        target === 'Salesforce'
          ? new Response(null, { status: 204 })
          : Response.json({
              updates: { updatedRows: 1 },
              data: [{ status: 'success' }],
              status: 'COMPLETE',
              results: [{}],
            })
      );
    vi.stubGlobal('fetch', fetch);
    const dest =
      target === 'Zoho'
        ? 'in'
        : target === 'Salesforce'
          ? 'test.my.salesforce.com'
          : 'test_spreadsheet_id';
    expect(await exportContact(target, dest, contact, 'secret')).toBe(true);
    const [url, opts] = fetch.mock.calls[0];
    expect(url).not.toContain('secret');
    expect(opts.redirect).toBe('error');
    expect(opts.body).toContain(contact.email);
    expect(opts.body).not.toContain('secret');
    if (target === 'Google Sheets')
      expect(url).toContain('valueInputOption=RAW');
  }
);
it('prevents user-controlled token destinations', () => {
  for (const key of ['Zoho', 'Salesforce', 'Google Sheets'] as const)
    expect(() => contactRequest(key, 'user@evil.invalid', contact)).toThrow();
});
it.each(['send', 'reply', 'optout', 'stock', 'claimed', 'phone', 'paused'])(
  'recovery revalidation %s',
  async (mode) => {
    const now = Date.now();
    const job = {
      id: 'cart',
      account_id: 'acct',
      shop: access.shop,
      catalog: '123',
      conversation_id: 'thread',
      created_at: new Date(now - 8000000).toISOString(),
      checkout_at: new Date(now - 7000000).toISOString(),
      state: 'waiting' as const,
      items: [item],
      consent_by: 'user',
      recovery_due: new Date(now - 1000).toISOString(),
      recovery_template: 'id',
      recovery_phone: contact.phone,
      recovery_revision: 'rev',
    };
    const rows: Record<string, unknown> = {
      commerce_stores: { ...job, products: [item], admin_token: 'key' },
      conversations: { contact_id: 'contact' },
      profiles: { user_id: 'user' },
      message_templates:
        mode === 'paused' ? { ...template, status: 'PAUSED' } : template,
      contacts: mode === 'phone' ? { phone: 'changed' } : contact,
      messages: {
        created_at: new Date(
          now - (mode === 'reply' ? 1000 : 8000000)
        ).toISOString(),
      },
      commerce_carts: mode === 'claimed' ? null : { id: 'cart' },
    };
    const db = {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          neq: () => chain,
          order: () => chain,
          is: () => chain,
          update: () => chain,
          limit: () => chain,
          maybeSingle: async () => ({ data: rows[table] }),
        };
        return chain;
      },
      rpc: async () => ({ data: mode !== 'optout' }),
    };
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ data: { nodes: [mode === 'stock' ? null : node] } })
        )
    );
    await recover(db as unknown as SupabaseClient, job);
    expect(h.send).toHaveBeenCalledTimes(mode === 'send' ? 1 : 0);
    if (mode === 'send')
      expect(h.send.mock.calls[0][2]).toMatchObject({
        templateName: 'cart',
        automatedRecovery: true,
      });
  }
);
