import { loadBillingState } from './server'
import { PaymentRequiredError } from '@/lib/auth/account'

const disabled = Object.freeze({usable:false, ai:false, flows:false, api:false})

// Persist messages independently of billing. An unavailable plan must never
// authorize a model call, automation or delivery to a third-party endpoint.
export async function inboundAccess(db: Parameters<typeof loadBillingState>[0], accountId: string) {
  try {
    const {plan, usable} = await loadBillingState(db, accountId)
    if (usable !== true) return disabled
    return {
      usable: true,
      ai: plan.feature_ai === true,
      flows: plan.feature_flows === true,
      api: plan.feature_api === true,
    }
  } catch (error) {
    if (!(error instanceof PaymentRequiredError)) {
      console.error('[webhook] Billing unavailable. Skipping paid actions for this event.')
    }
    return disabled
  }
}
