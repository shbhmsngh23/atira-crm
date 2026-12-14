import { afterEach, expect, it, vi } from 'vitest'
import { PostgrestClient } from '@supabase/postgrest-js'
import { createPollingChannel } from './client'

afterEach(() => vi.useRealTimers())

it('orders the latest events, sends inserts once and shares an update snapshot', async () => {
  vi.useFakeTimers()
  let rows = [{ id: '1', value: 'original' }]
  const fetcher = vi.fn(async (_url: RequestInfo | URL) => Response.json(rows))
  const db = new PostgrestClient('https://example.invalid', {fetch: fetcher})
  const added = vi.fn(), changed = vi.fn(), deleted = vi.fn()
  const channel = createPollingChannel(db, 'test')
    .on('postgres_changes', { table: 'messages', event: 'INSERT' }, added)
    .on('postgres_changes', { table: 'messages', event: 'UPDATE' }, changed)
    .on('postgres_changes', { table: 'messages', event: 'DELETE' }, deleted)
    .subscribe()
  await vi.advanceTimersByTimeAsync(1)
  expect(changed).not.toHaveBeenCalled()
  expect(added).not.toHaveBeenCalled()
  expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('order')).toBe('created_at.desc,id.desc')
  rows = [{id:'2', value:'second'}, {id:'1', value:'updated'}]
  await vi.advanceTimersByTimeAsync(5000)
  expect(added).toHaveBeenCalledTimes(1)
  expect(changed).toHaveBeenCalledTimes(1)
  expect(fetcher).toHaveBeenCalledTimes(2)
  rows = [rows[0]]
  await vi.advanceTimersByTimeAsync(5000)
  expect(deleted).toHaveBeenCalledTimes(1)
  await channel.unsubscribe()
  await vi.advanceTimersByTimeAsync(5000)
  expect(fetcher).toHaveBeenCalledTimes(3)
})
