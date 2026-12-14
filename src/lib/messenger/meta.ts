const version = process.env.META_GRAPH_API_VERSION || 'v27.0'

export interface FacebookPage {
  id: string
  name: string
  access_token: string
}

async function graph<T>(url: URL, token: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
    headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${token}` },
  })
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string } }
  if (!response.ok) throw new Error(payload.error?.message || `Meta request failed (${response.status})`)
  return payload as T
}

export async function listFacebookPages(userToken: string): Promise<FacebookPage[]> {
  const pages: FacebookPage[] = []
  const url = new URL(`https://graph.facebook.com/${version}/me/accounts`)
  url.searchParams.set('fields', 'id,name,access_token')
  url.searchParams.set('limit', '100')
  for (let page = 0; page < 10; page++) {
    const result = await graph<{ data?: FacebookPage[]; paging?: { cursors?: { after?: string } } }>(url, userToken)
    pages.push(...(result.data ?? []))
    const cursor = result.paging?.cursors?.after
    if (!cursor || !result.data?.length) break
    url.searchParams.set('after', cursor)
  }
  return pages.filter((page) => /^\d+$/.test(page.id) && page.name && page.access_token)
}

export async function subscribeMessengerPage(pageId: string, pageToken: string): Promise<void> {
  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/subscribed_apps`)
  url.searchParams.set('subscribed_fields', 'messages,messaging_postbacks')
  await graph(url, pageToken, { method: 'POST' })
}

export async function unsubscribeMessengerPage(pageId: string, pageToken: string): Promise<void> {
  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}/subscribed_apps`)
  await graph(url, pageToken, { method: 'DELETE' })
}

export async function getMessengerPageName(pageId: string, pageToken: string): Promise<string> {
  const url = new URL(`https://graph.facebook.com/${version}/${encodeURIComponent(pageId)}`)
  url.searchParams.set('fields', 'id,name')
  const page = await graph<{ id: string; name?: string }>(url, pageToken)
  if (page.id !== pageId) throw new Error('Meta returned a different Page than the one selected.')
  return page.name || page.id
}

export async function getMessengerProfile(senderId: string, token: string) {
  if (!/^\d+$/.test(senderId)) throw new Error('Invalid Messenger sender')
  const url = new URL('https://graph.facebook.com/' + version + '/' + senderId)
  url.searchParams.set('fields', 'first_name,last_name,profile_pic')
  const user = await graph<{id?: string; first_name?: string; last_name?: string; profile_pic?: string}>(url, token)
  if (user.id && user.id !== senderId) throw new Error('Messenger sender mismatch')
  return {
    username: undefined,
    name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || undefined,
    profile_pic: user.profile_pic,
  }
}
