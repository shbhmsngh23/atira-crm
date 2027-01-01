export const tests = {
  contains: 'Message contains',
  starts: 'Message starts with',
  equals: 'Message equals',
  excludes: 'Message excludes',
  company: 'Company equals',
  domain: 'Email domain equals',
  hours: 'During working hours',
  outside: 'Outside working hours',
};
export type Filter = {
  kind: keyof typeof tests;
  value: string;
  end?: string;
  days?: number[];
  zone?: string;
};
export type Group = { mode: 'all' | 'any'; rules: Filter[] };
export type Sample = {
  message?: string;
  company?: string | null;
  email?: string | null;
};
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const isWindow = (f: Filter) =>
  f.kind === 'hours' || f.kind === 'outside';
export function invalidGroup(raw: unknown): string | null {
  if (raw === undefined) return null;
  const g = raw as Group;
  if (
    !g ||
    !['all', 'any'].includes(g.mode) ||
    !Array.isArray(g.rules) ||
    g.rules.length < 1 ||
    g.rules.length > 10
  )
    return 'Choose all or any and add 1–10 filters.';
  for (const f of g.rules) {
    if (
      !f ||
      typeof f.kind !== 'string' ||
      !Object.hasOwn(tests, f.kind) ||
      typeof f.value !== 'string' ||
      !f.value.trim() ||
      f.value.length > 200
    )
      return 'Each filter needs a valid value of up to 200 characters.';
    if (
      f.kind === 'domain' &&
      !/^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
        f.value.trim()
      )
    )
      return 'Enter an email domain such as example.com.';
    if (isWindow(f)) {
      if (
        !clock.test(f.value) ||
        typeof f.end !== 'string' ||
        !clock.test(f.end) ||
        f.value === f.end
      )
        return 'Choose different start and end times.';
      if (
        !Array.isArray(f.days) ||
        !f.days.length ||
        f.days.length > 7 ||
        !f.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      )
        return 'Choose at least one workday.';
      if (typeof f.zone !== 'string' || !f.zone || f.zone.length > 80)
        return 'Choose a time zone.';
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: f.zone });
      } catch {
        return 'Choose a valid time zone.';
      }
    }
  }
  return null;
}
export function evaluateFilters(raw: unknown, sample: Sample, at = new Date()) {
  if (raw === undefined) return { pass: true, checks: [] };
  if (invalidGroup(raw) || !Number.isFinite(at.getTime()))
    return { pass: false, checks: [] };
  const g = raw as Group;
  const tidy = (v: unknown) =>
    typeof v === 'string' ? v.trim().toLowerCase() : '';
  const text = tidy(sample.message);
  const checks = g.rules.map((f) => {
    const value = tidy(f.value);
    switch (f.kind) {
      case 'company':
        return tidy(sample.company) === value;
      case 'domain': {
        const parts = tidy(sample.email).split('@');
        return parts.length === 2 && !!parts[0] && parts[1] === value;
      }
      case 'equals':
        return text === value;
      case 'starts':
        return text.startsWith(value);
      case 'contains':
        return text.includes(value);
      case 'excludes':
        return !!text && !text.includes(value);
      case 'hours':
      case 'outside': {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: f.zone,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(at);
        const part = (key: string) => parts.find((p) => p.type === key)!.value;
        const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
          part('weekday')
        );
        const time = part('hour') + ':' + part('minute'),
          end = f.end!,
          start = f.value;
        // A shift that crosses midnight belongs to its starting day.
        const active =
          start < end
            ? f.days!.includes(day) && time >= start && time < end
            : (f.days!.includes(day) && time >= start) ||
              (f.days!.includes((day + 6) % 7) && time < end);
        return f.kind === 'hours' ? active : !active;
      }
    }
  });
  return {
    checks,
    pass: g.mode === 'all' ? checks.every(Boolean) : checks.some(Boolean),
  };
}
