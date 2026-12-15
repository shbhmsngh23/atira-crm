import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { planMatches, matchesCreditPayment, verifyWebhookSignature } from './razorpay';

const SECRET = 'whsec_test';
const BODY = '{"event":"subscription.activated"}';
const GOOD = createHmac('sha256', SECRET).update(BODY).digest('hex');

describe('verifyWebhookSignature', () => {
  it('accepts the HMAC of the raw body', () => {
    expect(verifyWebhookSignature(BODY, GOOD, SECRET)).toBe(true);
    expect(verifyWebhookSignature(BODY, ` ${GOOD.toUpperCase()} `, SECRET)).toBe(true);
  });

  it('rejects a tampered body, a wrong secret, or a missing header', () => {
    expect(verifyWebhookSignature(`${BODY} `, GOOD, SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, GOOD, 'other')).toBe(false);
    expect(verifyWebhookSignature(BODY, null, SECRET)).toBe(false);
    expect(verifyWebhookSignature(BODY, 'abc', SECRET)).toBe(false);
  });

  it('rejects everything when no secret is configured', () => {
    expect(verifyWebhookSignature(BODY, GOOD, '')).toBe(false);
  });
});

describe('AI wallet settlement', () => {
  const paid = { amount: 19900, amount_paid: 19900, currency: 'INR' };
  it('matches the complete INR payment', () => {
    expect(matchesCreditPayment(paid, 19900)).toBe(true);
  });
  it('rejects partial, inconsistent, missing or foreign payments', () => {
    for (const changes of [{amount_paid: 100}, {amount: 20000}, {amount_paid: undefined}, {currency:'USD'}]) {
      expect(matchesCreditPayment({...paid,...changes}, 19900)).toBe(false);
    }
  });
});

it('accepts only the selected INR subscription amount and exact billing cycle',()=>{
  const plan={id:'plan_123',period:'monthly',interval:1,item:{currency:'INR',amount:199900}}
  expect(planMatches(plan,plan.id,'monthly',199900)).toBe(true)
  expect(planMatches(plan,plan.id,'yearly',199900)).toBe(false)
  expect(planMatches(plan,'plan_456','monthly',199900)).toBe(false)
  expect(planMatches({...plan,interval:2},plan.id,'monthly',199900)).toBe(false)
  expect(planMatches({...plan,item:{...plan.item,currency:'USD'}},plan.id,'monthly',199900)).toBe(false)
  expect(planMatches(plan,plan.id,'monthly',249900)).toBe(false)
})
