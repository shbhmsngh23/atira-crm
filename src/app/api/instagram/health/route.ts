import { NextResponse } from "next/server";
import { requireRole, toErrorResponse } from "@/lib/auth/account";
import { createAdminClient } from "@/lib/backend/server";
import { decrypt } from "@/lib/whatsapp/encryption";
import { getInstagramIdentity, getInstagramPageBinding, getInstagramPageWebhookFields } from "@/lib/instagram/meta";

/** Admin-only, secret-free diagnostics for the live Instagram connection. */
export async function GET() {
  try {
    const { accountId } = await requireRole("admin");
    const client = createAdminClient();
    const [{ data: instagram, error: instagramError }, { data: page, error: pageError }] = await Promise.all([
      client.from("instagram_config").select("instagram_account_id, username, access_token, status")
        .eq("account_id", accountId).maybeSingle(),
      client.from("messenger_config").select("page_id, page_name, access_token, status")
        .eq("account_id", accountId).maybeSingle(),
    ]);
    if (instagramError) throw instagramError;
    if (pageError) throw pageError;
    if (!instagram || instagram.status !== "connected") {
      return NextResponse.json({ connected: false, reason: "instagram_not_connected" });
    }
    if (!page || page.status !== "connected") {
      return NextResponse.json({ connected: true, pageConnected: false, username: instagram.username, reason: "facebook_page_not_connected" });
    }

    const pageToken = decrypt(page.access_token);
    const [identity, binding, fields] = await Promise.all([
      getInstagramIdentity(instagram.instagram_account_id, decrypt(instagram.access_token)),
      getInstagramPageBinding(page.page_id, decrypt(instagram.access_token)),
      getInstagramPageWebhookFields(page.page_id, pageToken),
    ]);
    return NextResponse.json({
      connected: true,
      username: identity.username ?? instagram.username,
      facebookPage: page.page_name,
      pageLinkedToInstagram: binding.instagramAccounts.length
        ? binding.instagramAccounts.some((account) => account.id === instagram.instagram_account_id)
        : null,
      pageLinkCheck: binding.instagramAccounts.length
        ? "verified"
        : "not_exposed_by_current_meta_permissions",
      linkedInstagramAccountIds: binding.instagramAccounts.map((account) => account.id),
      instagramBusinessAccountId: binding.instagramBusinessAccount?.id ?? null,
      connectedInstagramAccountId: binding.connectedInstagramAccount?.id ?? null,
      pageWebhookSubscribedToMessages: fields.includes("messages"),
      pageWebhookFields: fields,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
