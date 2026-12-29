class GraphError extends Error {
  constructor(message: string, readonly code?: number, readonly status?: number) {
    super(message)
  }
}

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
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string; code?: number } }
  if (!response.ok || payload.error) throw new GraphError(payload.error?.message || 'Meta request failed', payload.error?.code, response.status)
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
  type Profile = { id?: string; name?: string; first_name?: string; last_name?: string; profile_pic?: string }
  const read = async (fields: string) => {
    url.searchParams.set('fields', fields)
    const profile = await graph<Profile>(url, token)
    if (profile.id && profile.id !== senderId) throw new Error('Messenger sender mismatch')
    return profile
  }
  let user: Profile
  try {
    user = await read('name,first_name,last_name,profile_pic')
  } catch (error) {
    if (!(error instanceof GraphError)) throw error
    console.warn('[contact profile] messenger lookup', { status: error.status, code: error.code })
    // Older field sets can reject the combined query. Never retry access or token errors.
    if (error.code !== 100 || error.status === 403) throw error
    try {
      user = await read('first_name,last_name,profile_pic')
    } catch (fallback) {
      if (!(fallback instanceof GraphError) || fallback.code !== 100 || fallback.status === 403) throw fallback
      user = await read('name')
    }
  }
  const name = user.name?.trim() || [user.first_name, user.last_name].filter(Boolean).join(' ').trim()
  let photo = user.profile_pic
  // Graph can return only the scoped ID even when the picture edge is available.
  if (!photo) {
    const picture = new URL(url.origin + url.pathname + '/picture?type=large&redirect=false')
    const result = await graph<{data?: {is_silhouette?: boolean; url?: string}}>(picture, token).catch(() => null)
    if (result?.data?.is_silhouette === false) photo = result.data.url
  }
  return { username: undefined, name: name || undefined, profile_pic: photo }
}
