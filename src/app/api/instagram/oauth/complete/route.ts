import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createAdminClient } from "@/lib/backend/server";
import { decrypt, encrypt } from "@/lib/whatsapp/encryption";
import { getInstagramIdentity, getInstagramPageBinding, subscribeInstagramMessages } from "@/lib/instagram/meta";
import { isAllowedAppOrigin } from "@/lib/backend/origin";

export const runtime = "nodejs";

const COOKIE = "atira_instagram_oauth_pending";

interface PendingInstagramLogin {
  accountId: string;
  userId: string;
  accessToken: string;
  instagramAccountIds: string[];
  expiresAt: number;
}

export async function POST(request: NextRequest) {
  const cookie = request.cookies.get(COOKIE)?.value;
  if (!cookie) return NextResponse.json({ error: "Instagram sign-in expired. Start again." }, { status: 400 });
  if (!isAllowedAppOrigin(request)) {
    return NextResponse.json({ error: "Origin is not allowed." }, { status: 403 });
  }

  let response: NextResponse;
  try {
    const ctx = await requireRole("admin");
    const pending = JSON.parse(decrypt(cookie)) as PendingInstagramLogin;
    if (pending.accountId !== ctx.accountId || pending.userId !== ctx.userId || pending.expiresAt <= Date.now()) {
      throw new Error("Instagram sign-in expired or the active workspace changed. Start again.");
    }
    const body = await request.json().catch(() => ({})) as { instagram_account_id?: unknown };
    const instagramAccountId = typeof body.instagram_account_id === "string" ? body.instagram_account_id : "";
    if (!pending.instagramAccountIds.includes(instagramAccountId)) {
      return NextResponse.json({ error: "Choose an Instagram account returned by Meta." }, { status: 400 });
    }

    const identity = await getInstagramIdentity(instagramAccountId, pending.accessToken);
    const { data: pageConfig, error: pageConfigError } = await createAdminClient()
      .from("messenger_config").select("page_id, access_token, status")
      .eq("account_id", ctx.accountId).maybeSingle();
    if (pageConfigError) throw pageConfigError;
    if (!pageConfig || pageConfig.status !== "connected") {
      return NextResponse.json({ error: "Connect the Facebook Page linked to this Instagram account first, then reconnect Instagram." }, { status: 409 });
    }
    const pageAccessToken = decrypt(pageConfig.access_token);
    const binding = await getInstagramPageBinding(pageConfig.page_id, pending.accessToken);
    if (binding.instagramAccounts.length && !binding.instagramAccounts.some((account) => account.id === instagramAccountId)) {
      return NextResponse.json({ error: "The connected Facebook Page is not linked to the selected Instagram professional account. Connect the matching Page first." }, { status: 409 });
    }
    await subscribeInstagramMessages(pageConfig.page_id, pageAccessToken);
    const verifyToken = randomBytes(32).toString("hex");
    const { error } = await createAdminClient().from("instagram_config").upsert({
      account_id: ctx.accountId,
      user_id: ctx.userId,
      instagram_account_id: instagramAccountId,
      access_token: encrypt(pending.accessToken),
      verify_token: encrypt(verifyToken),
      username: identity.username || null,
      status: "connected",
      updated_at: new Date().toISOString(),
    }, { onConflict: "account_id" });
    if (error) throw error;

    response = NextResponse.json({ success: true, username: identity.username || null, webhook_verify_token: verifyToken });
    response.cookies.set(COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/instagram/oauth", maxAge: 0 });
    return response;
  } catch (error) {
    return toErrorResponse(error);
  }
}
