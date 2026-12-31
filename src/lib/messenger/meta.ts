class GraphError extends Error {
  constructor(message: string, readonly code?: number, readonly status?: number, readonly subcode?: number) {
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
  const payload = await response.json().catch(() => ({})) as { error?: { message?: string; code?: number; error_subcode?: number } }
  if (!response.ok || payload.error) throw new GraphError(payload.error?.message || 'Meta request failed', payload.error?.code, response.status, payload.error?.error_subcode)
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
  let user: Profile = {}
  for (const fields of ['first_name,last_name,profile_pic','profile_pic','name','first_name,last_name']) {
    try {
      const profile = await read(fields)
      user = { ...user, ...profile }
      if (user.name || user.first_name || user.last_name || fields === 'first_name,last_name,profile_pic') break
    } catch (error) {
      if (!(error instanceof GraphError)) throw error
      const { status, code, subcode } = error
      console.warn('[contact profile] messenger lookup', { fields, status, code, subcode })
      // Graph subcode 33 means the object is unavailable. Changing fields cannot help.
      if (status !== 400 || code !== 100 || subcode === 33) throw error
    }
  }
  const name = user.name?.trim() || [user.first_name, user.last_name].filter(Boolean).join(' ').trim()
  let photo = user.profile_pic
  // Graph can return only the scoped ID even when the picture edge is available.
  if (!photo) {
    const picture = new URL(url.origin + url.pathname + '/picture?type=large&redirect=false')
    const result = await graph<{data?: {is_silhouette?: boolean; url?: string}}>(picture, token).catch(error => {
      if (error instanceof GraphError) {
        const { status, code, subcode } = error
        console.warn('[contact profile] messenger photo', { status, code, subcode })
      }
      return null
    })
    if (result?.data?.is_silhouette === false) photo = result.data.url
  }
  return { username: undefined, name: name || undefined, profile_pic: photo }
}

// Only use participant details returned for this Page's own authorized thread.
// Never use public Facebook profile searches or guess an identity from a name.
export async function getPageSender(pageId: string, senderId: string, token: string) {
  if (!/^\d+$/.test(pageId) || !/^\d+$/.test(senderId) || pageId === senderId)
    throw new Error('Invalid Page conversation')
  let direct
  try {
    direct = await getMessengerProfile(senderId, token)
    if (direct.name && direct.profile_pic) return direct
  } catch (error) {
    if (!(error instanceof GraphError && error.status === 400 && error.code === 100 && error.subcode === 33)) throw error
  }
  const url = new URL('https://graph.facebook.com/' + version + '/' + pageId + '/conversations')
  url.searchParams.set('platform','MESSENGER')
  url.searchParams.set('user_id',senderId)
  url.searchParams.set('fields',direct?.profile_pic ? 'participants' : 'participants{id,name,picture.type(large)}')
  url.searchParams.set('limit','1')
  type Person = {id?:string; name?:string; picture?:{data?:{url?:string;is_silhouette?:boolean}}}
  try {
    type Conversations = {data?:{participants?:{data?:Person[]}}[]}
    let result: Conversations
    try {
      result = await graph<Conversations>(new URL(url),token)
    } catch (error) {
      if (!(error instanceof GraphError) || error.status !== 400 || ![100,10,200].includes(error.code ?? 0) || direct?.profile_pic) throw error
      // Retry an unsupported size modifier only for invalid fields, never a permission denial.
      if (error.code === 100 && error.subcode !== 33) {
        url.searchParams.set('fields','participants{id,name,picture}')
        try {
          result = await graph<Conversations>(new URL(url),token)
        } catch (retry) {
          if (!(retry instanceof GraphError) || retry.status !== 400 || ![100,10,200].includes(retry.code ?? 0)) throw retry
          url.searchParams.set('fields','participants')
          result = await graph<Conversations>(url,token)
        }
      } else {
        url.searchParams.set('fields','participants')
        result = await graph<Conversations>(url,token)
      }
    }
    const people = result.data?.[0]?.participants?.data ?? []
    const peer = people.length === 2 && people.some(p=>p.id===pageId) ? people.find(p=>p.id===senderId) : undefined
    const photo = peer?.picture?.data
    return {
      username: undefined,
      name: direct?.name || peer?.name?.trim() || undefined,
      profile_pic: direct?.profile_pic || (photo?.is_silhouette === false ? photo.url : undefined)
    }
  } catch (error) {
    if (error instanceof GraphError) console.warn('[contact profile] Page conversation lookup', error.status, error.code, error.subcode)
    if (!direct) throw error
    return direct
  }
}
