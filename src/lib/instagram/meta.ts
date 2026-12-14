const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";
const GRAPH_HOST = ["graph.facebook.com", "graph.instagram.com"].includes(process.env.INSTAGRAM_GRAPH_API_HOST || "")
  ? process.env.INSTAGRAM_GRAPH_API_HOST!
  : "graph.facebook.com";

export interface InstagramIdentity {
  id: string;
  username?: string;
}

export interface InstagramMessagingUserProfile {
  name?: string;
  username?: string;
  profile_pic?: string;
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

/** Read the customer identity exposed by Meta's Instagram Messaging User Profile API. */
export async function getInstagramMessagingUserProfile(
  instagramScopedUserId: string,
  accessToken: string,
): Promise<InstagramMessagingUserProfile> {
  if (!/^\d+$/.test(instagramScopedUserId)) throw new Error("Instagram sender ID is invalid.");
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(instagramScopedUserId)}`);
  url.searchParams.set("fields", "name,username,profile_pic");
  const profile = await graphRequest(url, accessToken, {signal: AbortSignal.timeout(8000)}) as InstagramMessagingUserProfile & { id?: string };
  if (profile.id && profile.id !== instagramScopedUserId) throw new Error("Meta returned a different Instagram sender.");
  return {
    name: typeof profile.name === "string" ? profile.name.trim() || undefined : undefined,
    username: typeof profile.username === "string" ? profile.username.replace(/^@/, "").trim() || undefined : undefined,
    profile_pic: typeof profile.profile_pic === "string" ? profile.profile_pic : undefined,
  };
}

/**
 * Download a profile photo only from Meta-owned media hosts. The URL is
 * short-lived, so callers should persist the bytes in the account's S3 media
 * bucket instead of saving Meta's expiring URL in contacts.avatar_url.
 */
export async function downloadInstagramProfilePicture(profilePicUrl: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  let parsed: URL;
  try { parsed = new URL(profilePicUrl); } catch { return null; }
  const isMetaMediaHost = (hostname: string) =>
    hostname === "fbcdn.net" || hostname.endsWith(".fbcdn.net") ||
    hostname === "cdninstagram.com" || hostname.endsWith(".cdninstagram.com") ||
    hostname === "fbsbx.com" || hostname.endsWith(".fbsbx.com");
  if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || !isMetaMediaHost(parsed.hostname)) return null;

  const signal = AbortSignal.timeout(8000);
  let response: Response | undefined;
  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    response = await fetch(parsed, { cache: "no-store", redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) break;
    const location = response.headers.get("location");
    if (!location || redirectCount === 3) return null;
    try { parsed = new URL(location, parsed); } catch { return null; }
    if (parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || !isMetaMediaHost(parsed.hostname)) return null;
  }
  if (!response?.ok || !isMetaMediaHost(new URL(response.url || parsed.href).hostname)) return null;
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() || "";
  if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) return null;
  const length = Number(response.headers.get("content-length") || 0);
  if (length > 2 * 1024 * 1024) return null;
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2 * 1024 * 1024) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  if (!size) return null;
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return { body, contentType };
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
  const appId = process.env.META_APP_ID?.trim();
  return result.data?.find(item => appId && item.id === appId)?.subscribed_fields ?? [];
}
