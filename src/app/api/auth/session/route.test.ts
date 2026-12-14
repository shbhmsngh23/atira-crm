import { NextRequest } from 'next/server'
import { describe, it, expect, vi } from 'vitest'
import { GET } from './route'
import { cognitoRequest } from '@/lib/backend/cognito'

vi.mock('@/lib/backend/cognito', () => ({
  authCookieNames: {access: 'access', id: 'id', refresh: 'refresh'},
  cognitoClientId: async () => 'app',
  cognitoRequest: vi.fn(async () => ({ AuthenticationResult: {AccessToken: 'new', IdToken: 'new'} })),
  verifyCognitoAccessToken: async () => ({claims: {sub: 'a', exp: Date.now()/1000 + 3600}}),
  verifyCognitoIdToken: async (token: string) => ({claims: { sub: token === 'wrong' ? 'b' : 'a' }, user: {id:'a'}}),
  setAuthCookies: (response: Response) => response.headers.append('set-cookie', 'access=renewed; HttpOnly'),
}))

const request = (cookie: string) => new NextRequest('https://example.invalid/api/auth/session', {headers:{cookie}})
describe('Cognito renewal', () => {
  it('renews when the browser has already removed expired access cookies', async () => {
    const res = await GET(request('refresh=valid'))
    expect((await res.json()).user.id).toBe('a')
    expect(res.headers.get('set-cookie')).toContain('HttpOnly')
    expect(cognitoRequest).toHaveBeenCalledTimes(1)
  })
  it('rejects mixed identities', async () => {
    expect((await GET(request('id=wrong; access=ok'))).status).toBe(401)
  })
  it('does not try to refresh a logged-out session', async () => {
    expect((await (await GET(request(''))).json()).session).toBeNull()
    expect(cognitoRequest).not.toHaveBeenCalled()
  })
})
