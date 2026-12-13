import { NextRequest, NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { encrypt } from "@/lib/whatsapp/encryption";
import { parseAppSecrets } from "@/lib/whatsapp/webhook-signature";
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from "@/lib/rate-limit";
import { exchangeSignupCode } from "@/lib/whatsapp/meta-api";
import { listAssignedInstagramAccounts } from "@/lib/instagram/meta";
import { isAllowedAppOrigin } from "@/lib/backend/origin";

export const runtime = "nodejs";

const COOKIE = "atira_instagram_oauth_pending";

export async function POST(request: NextRequest) {
  try {
    if (!isAllowedAppOrigin(request)) {
      return NextResponse.json({ error: "Origin is not allowed." }, { status: 403 });
    }
    const ctx = await requireRole("admin");
    const limit = await checkRateLimit(`instagram-oauth:${ctx.userId}`, RATE_LIMITS.adminAction);
    if (!limit.success) return rateLimitResponse(limit);

    const appId = process.env.META_APP_ID?.trim();
    const configId = process.env.META_INSTAGRAM_CONFIG_ID?.trim();
    const appSecret = parseAppSecrets(process.env.META_APP_SECRET)[0];
    if (!appId || !configId || !appSecret) {
      return NextResponse.json({ error: "Instagram Unified Login is not configured on this deployment." }, { status: 503 });
    }

    const body = await request.json().catch(() => ({})) as { code?: unknown };
    if (typeof body.code !== "string" || !body.code.trim() || body.code.length > 2000) {
      return NextResponse.json({ error: "The Meta sign-in code is missing or invalid." }, { status: 400 });
    }

    const accessToken = await exchangeSignupCode({ appId, appSecret, code: body.code.trim() });
    const accounts = await listAssignedInstagramAccounts(accessToken);
    if (!accounts.length) {
      return NextResponse.json({ error: "Meta did not return an Instagram professional account. Check that the configuration includes Instagram account access and messaging permissions." }, { status: 400 });
    }

    const pending = encrypt(JSON.stringify({
      accountId: ctx.accountId,
      userId: ctx.userId,
      accessToken,
      instagramAccountIds: accounts.map((account) => account.id),
      expiresAt: Date.now() + 10 * 60 * 1000,
    }));
    const response = NextResponse.json({ accounts });
    response.cookies.set(COOKIE, pending, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/instagram/oauth",
      maxAge: 10 * 60,
    });
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
