import { AsyncLocalStorage } from 'node:async_hooks';
import type { SupabaseClient } from './db-types';
import { containsMask, redactPhones } from './workspace-privacy';

// Never mutate the records used to deliver a reply. Redact the final JSON
// only, with policy evidence scoped to this one route invocation.
const scope = new AsyncLocalStorage<{ masked?: boolean }>();
export function observePolicy(value: string | null) {
  const state = scope.getStore();
  if (state && (value === 'yes' || value === 'no'))
    state.masked = state.masked || value === 'yes';
}

export async function integrationMask(db: SupabaseClient, workspace: string) {
  const { data, error } = await db.rpc('integration_mask_numbers', {
    workspace,
  });
  if (error || typeof data !== 'boolean')
    throw new Error('Workspace policy unavailable');
  return data;
}

export function privateResponse<A extends unknown[], R extends Response>(
  handler: (...args: A) => Promise<R>
) {
  return (...args: A) =>
    scope.run({}, async () => {
      const request = args[0];
      if (
        request instanceof Request &&
        ['PUT', 'POST', 'PATCH'].includes(request.method) &&
        request.headers.get('content-type')?.includes('json')
      ) {
        const input = await request
          .clone()
          .json()
          .catch(() => null);
        if (containsMask(input))
          return Response.json(
            { error: 'Remove masked values before saving.' },
            { status: 422 }
          );
      }
      const response = await handler(...args);
      const mask = scope.getStore()?.masked;
      if (
        !response.body ||
        mask === false ||
        (mask === undefined && process.env.ATIRA_TRUST_PROXY !== 'alb-append')
      )
        return response;
      if (mask === undefined && response.ok)
        return Response.json(
          { error: 'Workspace policy unavailable' },
          { status: 503 }
        );
      if (!response.headers.get('content-type')?.includes('json'))
        return Response.json({ error: 'JSON required' }, { status: 403 });
      const headers = new Headers(response.headers);
      for (const name of [
        'content-length',
        'content-location',
        'location',
        'etag',
      ])
        headers.delete(name);
      headers.set('cache-control', 'no-store');
      return Response.json(redactPhones(await response.json()), {
        status: response.status,
        headers,
      });
    });
}
