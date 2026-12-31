'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/backend/client';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/use-auth';

type Member = {
  user_id: string;
  full_name: string;
  email: string | null;
  role: string;
};
type Schedule = {
  user_id: string;
  available: boolean;
  skills: string[];
  capacity: number | null;
  zone: string;
  starts: number;
  ends: number;
  weekdays: number[];
};
const week = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const time = (value: number) =>
  [Math.floor(value / 60), value % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
const minutes = (value: string) =>
  Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const field =
  'block w-full rounded-md border bg-background px-3 py-2 text-sm mt-1';

export function TeamSchedule({ members }: { members: Member[] }) {
  const { user, accountId, canManageMembers } = useAuth();
  const roster = members.filter(
    (m) => m.role !== 'viewer' && (canManageMembers || m.user_id === user?.id)
  );
  const [selected, select] = useState('');
  const member =
    roster.find((m) => m.user_id === selected) ??
    roster.find((m) => m.user_id === user?.id) ??
    roster[0];
  const [rows, setRows] = useState<Schedule[]>();
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!accountId) return;
    let active = true;
    async function read() {
      const { data, error } = await createClient()
        .from('agent_schedule')
        .select('*')
        .eq('account_id', accountId);
      if (active) {
        setFailed(Boolean(error));
        if (!error) setRows(data ?? []);
      }
    }
    void read().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [accountId]);
  if (!member || !accountId) return null;
  if (failed)
    return <p role="alert">Routing settings unavailable. Reload to retry.</p>;
  if (!rows) return <p role="status">Loading routing settings…</p>;
  const row = rows.find((r) => r.user_id === member.user_id) ?? {
    user_id: member.user_id,
    available: true,
    capacity: null,
    zone: 'Asia/Kolkata',
    skills: [],
    starts: 0,
    ends: 0,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
  };
  async function save(form: FormData) {
    const next: Schedule = { ...row, available: form.has('available') };
    if (canManageMembers) {
      next.skills = Array.from(
        new Set(
          String(form.get('skills'))
            .split(',')
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean)
        )
      );
      next.capacity = form.get('capacity')
        ? Number(form.get('capacity'))
        : null;
      next.zone = String(form.get('zone')).trim();
      next.starts = minutes(String(form.get('from')));
      next.ends = minutes(String(form.get('until')));
      next.weekdays = form.getAll('days').map(Number);
      if (!next.weekdays.length)
        return toast.error('Select at least one working day.');
      if (next.skills.length > 25 || next.skills.some((v) => v.length > 48))
        return toast.error('Use up to 25 skills of 48 characters each.');
    }
    setSaving(true);
    try {
      const db = createClient();
      const { error } = canManageMembers
        ? await db.rpc('save_agent_schedule', {
            workspace: accountId,
            member_id: next.user_id,
            enabled: next.available,
            labels: next.skills,
            max_load: next.capacity,
            tz: next.zone,
            days: next.weekdays,
            start_min: next.starts,
            end_min: next.ends,
          })
        : await db.rpc('set_my_availability', {
            workspace: accountId,
            enabled: next.available,
          });
      if (error) throw new Error();
      setRows((old) => [
        ...(old ?? []).filter((r) => r.user_id !== next.user_id),
        next,
      ]);
      toast.success('Routing settings saved');
    } catch {
      toast.error(
        'Could not save routing settings. Check the time zone and permissions.'
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="bg-card space-y-4 rounded-xl border p-5 text-sm">
      <h3 className="font-semibold">Availability and shifts</h3>
      <p className="text-muted-foreground">
        Availability controls new automatic assignments. Current chats stay with
        their owner. Online presence is separate.
      </p>
      {canManageMembers && (
        <label className="block">
          Routing member
          <select
            className={field}
            disabled={saving}
            value={member.user_id}
            onChange={(e) => select(e.target.value)}
          >
            {roster.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || m.email || m.user_id}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        key={JSON.stringify(row)}
        onSubmit={(e) => {
          e.preventDefault();
          void save(new FormData(e.currentTarget));
        }}
      >
        <fieldset className="space-y-4" disabled={saving}>
          <label className="flex gap-2">
            <input
              type="checkbox"
              name="available"
              defaultChecked={row.available}
            />
            Available for new chats during shifts
          </label>
          {canManageMembers ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <label>
                  Skills, separated by commas
                  <input
                    name="skills"
                    className={field}
                    placeholder="Sales, Hindi"
                    defaultValue={row.skills.join(', ')}
                  />
                </label>
                <label>
                  Chat limit (blank for unlimited)
                  <input
                    name="capacity"
                    className={field}
                    type="number"
                    min={1}
                    max={10000}
                    defaultValue={row.capacity ?? ''}
                  />
                </label>
              </div>
              <div className="flex flex-wrap gap-3">
                {week.map((name, i) => (
                  <label key={name} className="flex gap-1">
                    <input
                      type="checkbox"
                      name="days"
                      value={i + 1}
                      defaultChecked={row.weekdays.includes(i + 1)}
                    />
                    {name}
                  </label>
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label>
                  Time zone
                  <input
                    required
                    name="zone"
                    className={field}
                    list="shift-zones"
                    defaultValue={row.zone}
                  />
                </label>
                <datalist id="shift-zones">
                  {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
                    <option key={z}>{z}</option>
                  ))}
                </datalist>
                <label>
                  Shift start
                  <input
                    required
                    className={field}
                    type="time"
                    name="from"
                    defaultValue={time(row.starts)}
                  />
                </label>
                <label>
                  Shift end
                  <input
                    required
                    className={field}
                    type="time"
                    name="until"
                    defaultValue={time(row.ends)}
                  />
                </label>
              </div>
              <p className="text-muted-foreground text-xs">
                Equal times mean all day. Overnight shifts start on the selected
                days. Open and pending chats count toward the limit.
              </p>
            </>
          ) : (
            <p>
              {row.weekdays.map((n) => week[n - 1]).join(', ')} ·{' '}
              {row.starts === row.ends
                ? 'All day'
                : time(row.starts) + ' – ' + time(row.ends)}{' '}
              · {row.zone}
            </p>
          )}
          <Button type="submit">
            {saving ? 'Saving…' : 'Save availability'}
          </Button>
        </fieldset>
      </form>
    </section>
  );
}
