import { NextRequest, NextResponse } from 'next/server';
import { requirePlatformAdmin } from '@/lib/admin/auth';
import { toErrorResponse } from '@/lib/auth/account';
import { isAllowedAppOrigin } from '@/lib/backend/origin';
import {
  isRazorpayConfigured,
  verifyPlan,
  RazorpayError,
} from '@/lib/billing/razorpay';
import { supabaseAdmin } from '@/lib/flows/admin-client';
import {
  checkRateLimit,
  rateLimitResponse,
  RATE_LIMITS,
} from '@/lib/rate-limit';

export async function GET() {
  try {
    await requirePlatformAdmin();
    const { data, error } = await supabaseAdmin()
      .from('plans')
      .select(
        'id,name,price_monthly_paise,price_yearly_paise,razorpay_plan_id_monthly,razorpay_plan_id_yearly'
      )
      .eq('is_public', true)
      .order('sort_order');
    if (error) throw error;
    const mode = !isRazorpayConfigured()
      ? 'disabled'
      : process.env.RAZORPAY_KEY_ID?.startsWith('rzp_live_')
        ? 'live'
        : 'test';
    return NextResponse.json(
      { plans: data ?? [], mode },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request))
      return NextResponse.json(
        { error: 'Origin not allowed' },
        { status: 403 }
      );
    const admin = await requirePlatformAdmin();
    const limit = await checkRateLimit(
      'plan-setup:' + admin.userId,
      RATE_LIMITS.adminAction
    );
    if (!limit.success) return rateLimitResponse(limit);
    const body = await request.json().catch(() => null);
    if (
      typeof body?.id !== 'string' ||
      !['monthly', 'yearly'].includes(body.cycle) ||
      typeof body.planId !== 'string'
    )
      return NextResponse.json(
        { error: 'Choose a cycle and an existing Razorpay plan.' },
        { status: 400 }
      );
    if (!isRazorpayConfigured())
      return NextResponse.json(
        { error: 'Configure Razorpay keys and webhook signing first.' },
        { status: 503 }
      );
    const ref = body.planId.trim();
    const column =
      body.cycle === 'monthly'
        ? 'razorpay_plan_id_monthly'
        : 'razorpay_plan_id_yearly';
    const price =
      body.cycle === 'monthly' ? 'price_monthly_paise' : 'price_yearly_paise';
    const db = supabaseAdmin();
    const { data: plan, error } = await db
      .from('plans')
      .select('*')
      .eq('id', body.id)
      .eq('is_public', true)
      .maybeSingle();
    if (error) throw error;
    if (!plan || plan[column])
      return NextResponse.json(
        { error: 'Plan missing or already linked. Reload the page.' },
        { status: 409 }
      );
    if (!(await verifyPlan(ref, body.cycle, plan[price])))
      return NextResponse.json(
        {
          error:
            'This Razorpay plan does not match the amount, INR currency and billing cycle.',
        },
        { status: 400 }
      );
    const { data: updated, error: writeError } = await db
      .from('plans')
      .update({ [column]: ref })
      .eq('id', body.id)
      .eq('is_public', true)
      .eq(price, plan[price])
      .is(column, null)
      .select('id')
      .maybeSingle();
    if (writeError?.code === '23505' || (!writeError && !updated))
      return NextResponse.json(
        { error: 'This plan was already linked or changed. Reload the page.' },
        { status: 409 }
      );
    if (writeError) throw writeError;
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof RazorpayError)
      return NextResponse.json(
        {
          error:
            'Unable to verify the Razorpay plan. Check the account, mode and ID.',
        },
        { status: 400 }
      );
    return toErrorResponse(error);
  }
}
