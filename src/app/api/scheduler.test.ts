import { afterEach, expect, it, vi } from 'vitest'
import * as broadcasts from './broadcasts/cron/route'
import * as flows from './flows/cron/route'
import * as automations from './automations/cron/route'

afterEach(() => vi.unstubAllEnvs())
for (const [name, route] of Object.entries({ broadcasts, flows, automations })) {
  it(name + ' accepts the scheduler method with the existing authentication guard', async () => {
    expect(route.POST).toBe(route.GET)
    const request = new Request('https://example.invalid/api/' + name + '/cron', {
      method: 'POST', headers: { 'x-cron-secret': 'invalid' }
    })
    vi.stubEnv('AUTOMATION_CRON_SECRET', '')
    expect((await route.POST(request)).status).toBe(503)
    vi.stubEnv('AUTOMATION_CRON_SECRET', 'testing')
    expect((await route.POST(request)).status).toBe(401)
  })
}
