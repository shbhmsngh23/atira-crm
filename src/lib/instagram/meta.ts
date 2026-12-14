const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";
const GRAPH_HOST = ["graph.facebook.com", "graph.instagram.com"].includes(process.env.INSTAGRAM_GRAPH_API_HOST || "")
  ? process.env.INSTAGRAM_GRAPH_API_HOST!
  : "graph.facebook.com";

export interface InstagramIdentity {
  id: string;
  username?: string;
}

export interface InstagramPageBinding {
  pageId: string;
  instagramAccount?: InstagramIdentity;
  instagramBusinessAccount?: InstagramIdentity;
  connectedInstagramAccount?: InstagramIdentity;
  instagramAccounts: InstagramIdentity[];
}

async function graphRequest(url: URL, accessToken: string, init?: RequestInit) {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${accessToken}` },
  });
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string } };
  if (!response.ok) throw new Error(payload.error?.message || `Instagram Graph API request failed (${response.status}).`);
  return payload;
}

export async function getInstagramIdentity(instagramAccountId: string, accessToken: string): Promise<InstagramIdentity> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(instagramAccountId)}`);
  url.searchParams.set("fields", "id,username");
  const identity = await graphRequest(url, accessToken) as InstagramIdentity;
  if (identity.id !== instagramAccountId) throw new Error("Meta returned a different Instagram account than the one selected.");
  return identity;
}

export async function listAssignedInstagramAccounts(accessToken: string): Promise<InstagramIdentity[]> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/me/assigned_instagram_accounts`);
  url.searchParams.set("fields", "id,username");
  url.searchParams.set("limit", "100");
  const result = await graphRequest(url, accessToken) as { data?: InstagramIdentity[] };
  return (result.data ?? []).filter((item) => typeof item.id === "string" && /^\d+$/.test(item.id));
}

export async function getInstagramPageBinding(pageId: string, userAccessToken: string): Promise<InstagramPageBinding> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(pageId)}`);
  url.searchParams.set("fields", "id,instagram_business_account{id,username},connected_instagram_account{id,username}");
  const page = await graphRequest(url, userAccessToken) as {
    id?: string;
    instagram_business_account?: InstagramIdentity;
    connected_instagram_account?: InstagramIdentity;
  };
  if (page.id !== pageId) throw new Error("Meta returned a different Facebook Page than the one connected.");
  const instagramBusinessAccount = page.instagram_business_account;
  const connectedInstagramAccount = page.connected_instagram_account;
  const instagramAccounts = [instagramBusinessAccount, connectedInstagramAccount]
    .filter((account): account is InstagramIdentity => Boolean(account?.id));
  return {
    pageId,
    instagramAccount: instagramBusinessAccount ?? connectedInstagramAccount,
    instagramBusinessAccount,
    connectedInstagramAccount,
    instagramAccounts,
  };
}

/**
 * Instagram messaging webhooks for Facebook Login are delivered through the
 * Facebook Page linked to the professional Instagram account. Subscribe the
 * Page with its Page access token; subscribing the Instagram user ID can
 * succeed or appear connected without enabling the Page webhook delivery path.
 */
export async function subscribeInstagramMessages(pageId: string, pageAccessToken: string): Promise<void> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(pageId)}/subscribed_apps`);
  url.searchParams.set("subscribed_fields", "messages,messaging_postbacks");
  await graphRequest(url, pageAccessToken, { method: "POST" });
}

export async function getInstagramPageWebhookFields(pageId: string, pageAccessToken: string): Promise<string[]> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(pageId)}/subscribed_apps`);
  url.searchParams.set("fields", "id,subscribed_fields");
  const result = await graphRequest(url, pageAccessToken) as {
    data?: Array<{ id?: string; subscribed_fields?: string[] }>;
  };
  return result.data?.[0]?.subscribed_fields ?? [];
}
