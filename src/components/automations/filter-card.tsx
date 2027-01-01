'use client';
import { useState } from 'react';
import { ListFilter, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  tests,
  invalidGroup,
  isWindow,
  evaluateFilters,
  type Filter,
  type Group,
} from '@/lib/automations/filters';

const input =
  'bg-background rounded-md border px-2 py-2 text-sm min-w-0 w-full';
const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function fresh(kind: Filter['kind']): Filter {
  return kind === 'hours' || kind === 'outside'
    ? {
        kind,
        value: '09:00',
        end: '18:00',
        days: [1, 2, 3, 4, 5],
        zone: 'Asia/Kolkata',
      }
    : { kind, value: '' };
}
export function FilterCard({
  raw,
  change,
}: {
  raw: unknown;
  change: (group?: Group) => void;
}) {
  const [message, setMessage] = useState(''),
    [email, setEmail] = useState(''),
    [company, setCompany] = useState(''),
    [instant, setInstant] = useState(() =>
      new Date().toISOString().slice(0, 16)
    );
  const group = raw as Group | undefined;
  const issue = invalidGroup(raw);
  if (
    raw !== undefined &&
    (!Array.isArray(group?.rules) ||
      group.rules.some((f) => !f || !Object.hasOwn(tests, f.kind)))
  )
    return (
      <div role="alert">
        Invalid filters.{' '}
        <Button type="button" onClick={() => change()}>
          Reset filters
        </Button>
      </div>
    );
  const rules = group?.rules ?? [];
  const mode = group?.mode ?? 'all';
  function update(next: Filter[]) {
    change(next.length ? { mode, rules: next } : undefined);
  }
  function edit(index: number, f: Filter) {
    update(rules.map((row, i) => (i === index ? f : row)));
  }
  const result = evaluateFilters(
    raw,
    { message, email, company },
    new Date(instant + 'Z')
  );
  return (
    <section aria-label="Automation filters" className="w-full max-w-xl">
      <div className="bg-border mx-auto h-6 w-px" />
      <div className="bg-card rounded-xl border text-sm shadow-sm">
        <div className="flex flex-wrap items-center gap-2 p-4">
          <ListFilter className="text-primary size-4" />
          <h2 className="mr-auto font-semibold">Trigger filters</h2>
          {rules.length > 1 && (
            <select
              className="bg-background rounded-md border p-1.5"
              aria-label="Filter logic"
              value={mode}
              onChange={(e) =>
                change({ mode: e.target.value as Group['mode'], rules })
              }
            >
              <option value="all">Match all · AND</option>
              <option value="any">Match any · OR</option>
            </select>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={rules.length >= 10}
            onClick={() => update([...rules, fresh('contains')])}
          >
            <Plus className="size-3" />
            Add filter
          </Button>
        </div>
        {!rules.length ? (
          <p className="text-muted-foreground px-4 pb-4 text-xs">
            Every matching trigger continues. Add filters to narrow when actions
            run.
          </p>
        ) : (
          <>
            <div className="space-y-3 px-4 pb-4">
              {rules.map((f, i) => {
                const n = i + 1;
                return (
                  <div key={i} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground w-6 text-xs font-medium">
                        {i ? (mode === 'all' ? 'AND' : 'OR') : 'IF'}
                      </span>
                      <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                        <select
                          className={input}
                          aria-label={'Filter ' + n}
                          value={f.kind}
                          onChange={(e) =>
                            edit(i, fresh(e.target.value as Filter['kind']))
                          }
                        >
                          {Object.entries(tests).map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                        </select>
                        {isWindow(f) ? (
                          <div className="flex items-center gap-1">
                            <input
                              className={input}
                              aria-label={'Start ' + n}
                              type="time"
                              value={f.value}
                              onChange={(e) =>
                                edit(i, { ...f, value: e.target.value })
                              }
                            />
                            –
                            <input
                              className={input}
                              aria-label={'End ' + n}
                              type="time"
                              value={f.end ?? ''}
                              onChange={(e) =>
                                edit(i, { ...f, end: e.target.value })
                              }
                            />
                          </div>
                        ) : (
                          <input
                            className={input}
                            aria-label={'Value ' + n}
                            maxLength={200}
                            value={f.value}
                            placeholder={
                              f.kind === 'domain' ? 'example.com' : 'Enter text'
                            }
                            onChange={(e) =>
                              edit(i, { ...f, value: e.target.value })
                            }
                          />
                        )}
                      </div>
                      <button
                        aria-label={'Remove filter ' + n}
                        type="button"
                        className="hover:bg-muted rounded p-1"
                        onClick={() => update(rules.filter((_, j) => j !== i))}
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                    {isWindow(f) && (
                      <div className="flex flex-wrap items-center gap-1 pl-8">
                        {days.map((label, d) => {
                          const selected =
                            Array.isArray(f.days) && f.days.includes(d);
                          return (
                            <button
                              type="button"
                              key={d}
                              aria-pressed={selected}
                              className={
                                'rounded-md p-1.5 text-xs ' +
                                (selected
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-muted')
                              }
                              onClick={() =>
                                edit(i, {
                                  ...f,
                                  days: selected
                                    ? f.days!.filter((x) => x !== d)
                                    : [...(f.days ?? []), d],
                                })
                              }
                            >
                              {label}
                            </button>
                          );
                        })}
                        <input
                          className={input + ' max-w-40'}
                          aria-label={'Time zone ' + n}
                          placeholder="Asia/Kolkata"
                          value={f.zone ?? ''}
                          onChange={(e) =>
                            edit(i, { ...f, zone: e.target.value })
                          }
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {issue && (
              <p role="alert" className="px-4 pb-3 text-xs text-amber-600">
                {issue}
              </p>
            )}
            <details className="bg-muted/30 rounded-b-xl border-t p-4">
              <summary className="cursor-pointer font-medium">
                Test filters
              </summary>
              <p className="text-muted-foreground my-2 text-xs">
                Assumes the trigger fired. Sample data stays here. No actions
                run.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label>
                  Message
                  <input
                    className={input}
                    aria-label="Sample message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                <label>
                  Event time · UTC
                  <input
                    className={input}
                    type="datetime-local"
                    aria-label="Sample time UTC"
                    value={instant}
                    onChange={(e) => setInstant(e.target.value)}
                  />
                </label>
                <label>
                  Company
                  <input
                    className={input}
                    aria-label="Sample company"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                  />
                </label>
                <label>
                  Email
                  <input
                    className={input}
                    aria-label="Sample email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
              </div>
              <div
                role="status"
                className="mt-3 flex flex-wrap items-center gap-2"
              >
                <strong className="mr-auto">
                  {issue || !instant
                    ? 'Complete the filters and sample time'
                    : result.pass
                      ? 'Would continue'
                      : 'Would stop'}
                </strong>
                {result.checks.map((ok, i) => (
                  <span
                    key={i}
                    className={
                      'rounded-full px-2 py-1 text-xs ' +
                      (ok
                        ? 'bg-emerald-500/15 text-emerald-600'
                        : 'bg-muted text-muted-foreground')
                    }
                  >
                    {i + 1} · {ok ? 'Match' : 'Miss'}
                  </span>
                ))}
              </div>
            </details>
          </>
        )}
      </div>
    </section>
  );
}
