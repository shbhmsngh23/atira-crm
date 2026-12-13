const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";
const GRAPH_HOST = ["graph.facebook.com", "graph.instagram.com"].includes(process.env.INSTAGRAM_GRAPH_API_HOST || "")
  ? process.env.INSTAGRAM_GRAPH_API_HOST!
  : "graph.facebook.com";

export interface InstagramIdentity {
  id: string;
  username?: string;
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

export async function subscribeInstagramMessages(instagramAccountId: string, accessToken: string): Promise<void> {
  const url = new URL(`https://${GRAPH_HOST}/${GRAPH_VERSION}/${encodeURIComponent(instagramAccountId)}/subscribed_apps`);
  url.searchParams.set("subscribed_fields", "messages");
  await graphRequest(url, accessToken, { method: "POST" });
}
