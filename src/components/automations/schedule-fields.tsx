import type { ReactNode } from 'react';
import { scheduleProblem } from '@/lib/automations/schedule';
export function ScheduleFields({
  config: c,
  change,
  children,
}: {
  config: Record<string, unknown>;
  change: (v: Record<string, unknown>) => void;
  children: ReactNode;
}) {
  const days: number[] = Array.isArray(c.days) ? c.days : [];
  const patch = (p: Record<string, unknown>) => change({ ...c, ...p });
  const field = 'block w-full mt-1 rounded-md border bg-background px-2 py-2';
  return (
    <section aria-label="Recurring schedule" className="space-y-3 text-sm">
      <label className="block">
        Local time
        <input
          className={field}
          type="time"
          value={String(c.schedule ?? '')}
          onChange={(e) => patch({ schedule: e.target.value })}
        />
      </label>
      <label className="block">
        Schedule time zone
        <select
          className={field}
          value={String(c.zone ?? '')}
          onChange={(e) => patch({ zone: e.target.value })}
        >
          <option value="">Choose time zone</option>
          {Array.from(
            new Set([
              'Asia/Kolkata',
              'UTC',
              ...Intl.supportedValuesOf('timeZone'),
            ])
          ).map((z) => (
            <option key={z}>{z}</option>
          ))}
        </select>
      </label>
      <div className="flex justify-between">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d, i) => (
          <button
            key={d}
            type="button"
            aria-pressed={days.includes(i)}
            className="aria-pressed:bg-primary aria-pressed:text-primary-foreground rounded border px-1 py-2 text-xs"
            onClick={() =>
              patch({
                days: days.includes(i)
                  ? days.filter((x) => x !== i)
                  : [...days, i],
              })
            }
          >
            {d}
          </button>
        ))}
      </div>
      <div>Audience tag{children}</div>
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          checked={c.audience_confirmed === true}
          onChange={(e) => patch({ audience_confirmed: e.target.checked })}
        />
        I have permission to contact this audience.
      </label>
      <p className="text-muted-foreground text-xs">
        {scheduleProblem(c) ??
          'Repeats weekly on selected days. Runs once per local date.'}{' '}
        Only tagged contacts with eligible phone numbers qualify. Scheduled
        messages require a WhatsApp template and existing WhatsApp chat.
      </p>
    </section>
  );
}
