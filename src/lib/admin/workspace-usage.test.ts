import { expect, it, vi } from 'vitest'
import { creditTotals } from './workspace-usage'
vi.mock('@/lib/flows/admin-client', () => ({}))
it('sums actual AI ledger charges separately from purchases and adjustments', () => {
  expect(creditTotals([
    { reason: 'purchase', delta_credits: '100' },
    { reason: 'admin_adjustment', delta_credits: -50 },
    { reason: 'auto_reply', delta_credits: -5 },
    { reason: 'draft', delta_credits: '-7' },
    { reason: 'refund', delta_credits: 2 },
  ])).toEqual({ purchased: 100, spent: 12 })
})
