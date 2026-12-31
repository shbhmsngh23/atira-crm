import type { ReportMessage } from './team-report';

function counts() {
  return {
    inbound: 0,
    requests: 0,
    answered: 0,
    within: 0,
    waiting: 0,
    overdue: 0,
    human: 0,
    automated: 0,
    failed: 0,
  };
}

// Input is oldest first. Attribute a response to the day a request began,
// even when the conversation crosses midnight. Count each message separately.
export function serviceReport(
  rows: ReportMessage[],
  minutes: number,
  until: number
) {
  const daily = new Map<string, ReturnType<typeof counts>>();
  const pending = new Map<string, { start: number; day: string }>();
  const peak = Array<number>(24).fill(0);
  for (const row of rows) {
    const time = Date.parse(row.created_at);
    if (!Number.isFinite(time) || time >= until) continue;
    const day = new Date(time).toISOString().slice(0, 10);
    const id = row.conversation_id;
    const inbound = row.sender_type === 'customer';
    if (!inbound && !['bot', 'agent'].includes(row.sender_type)) continue;
    const bucket = daily.get(day) ?? counts();
    daily.set(day, bucket);
    if (inbound) {
      bucket.inbound++;
      peak[new Date(time).getUTCHours()]++;
      if (!pending.has(id)) {
        pending.set(id, { start: time, day });
        bucket.requests++;
      }
      continue;
    }
    if (row.status === 'failed') {
      bucket.failed++;
      continue;
    }
    if (!['sent', 'delivered', 'read'].includes(row.status)) continue;
    if (row.sender_type === 'bot') bucket.automated++;
    else bucket.human++;
    const open = pending.get(id);
    if (!open) continue;
    const origin = daily.get(open.day)!;
    origin.answered++;
    if (time - open.start <= minutes * 60000) origin.within++;
    pending.delete(id);
  }
  for (const { start, day } of pending.values()) {
    const origin = daily.get(day)!;
    origin.waiting++;
    if (until - start > minutes * 60000) origin.overdue++;
  }
  const total = counts();
  const days = Array.from(daily, ([day, values]) => {
    for (const key of Object.keys(total) as (keyof typeof total)[])
      total[key] += values[key];
    return { day, ...values };
  });
  return {
    total,
    days,
    peakHour: total.inbound ? peak.indexOf(Math.max(...peak)) : null,
  };
}
export function serviceCsv(
  report: ReturnType<typeof serviceReport>,
  minutes: number
) {
  return [
    'Date (UTC),Inbound,Requests,Answered,Within ' +
      minutes +
      ' min,Waiting,Overdue,Human replies,Automated replies,Failed',
    ...report.days.map((d) =>
      [
        d.day,
        d.inbound,
        d.requests,
        d.answered,
        d.within,
        d.waiting,
        d.overdue,
        d.human,
        d.automated,
        d.failed,
      ].join(',')
    ),
  ].join('\r\n');
}
