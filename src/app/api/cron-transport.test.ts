import {readFileSync} from 'node:fs'
import {afterEach, expect, it, vi} from 'vitest'
import * as broadcasts from './broadcasts/cron/route'
import * as flows from './flows/cron/route'
import * as automations from './automations/cron/route'

afterEach(() => vi.unstubAllEnvs())
it('AWS scheduler uses authenticated routes and never forwards the secret to redirects', async () => {
  const template = readFileSync('infra/aws/ecs-fargate.yml','utf8')
  const code = template.split('CronSchedulerFunction:')[1].split('CronSchedule:')[0]
  expect(code).toContain("method: 'GET'")
  expect(code).toContain("redirect: 'error'")
  expect(code).toContain("'x-cron-secret': secret.AUTOMATION_CRON_SECRET")
  vi.stubEnv('AUTOMATION_CRON_SECRET','test-only')
  for(const [name,handler] of Object.entries({broadcasts,flows,automations})) {
    const path = '/api/' + name + '/cron'
    expect(code).toContain(path)
    const response = await handler.GET(new Request('https://example.invalid'+path))
    expect(response.status).toBe(401)
  }
})
