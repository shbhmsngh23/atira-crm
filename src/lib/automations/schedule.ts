export function scheduleProblem(c: Record<string, unknown>) {
  if (!c.schedule) return 'schedule is required';
  if (
    typeof c.schedule !== 'string' ||
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.schedule)
  )
    return 'Select a local time using HH:mm.';
  if (
    !Array.isArray(c.days) ||
    !c.days.length ||
    !c.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
  )
    return 'Select at least one weekday.';
  if (
    typeof c.zone !== 'string' ||
    !/^(UTC|[A-Za-z_]+\/[A-Za-z_+\d/-]+)$/.test(c.zone)
  )
    return 'Choose an IANA time zone.';
  try {
    new Intl.DateTimeFormat('en', { timeZone: c.zone });
  } catch {
    return 'Invalid time zone.';
  }
  if (
    typeof c.tag_id !== 'string' ||
    !/^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(c.tag_id)
  )
    return 'Select an audience tag.';
  if (c.audience_confirmed !== true)
    return 'Confirm permission for this tagged audience.';
  return null;
}
type Step = { step_type: string; branches?: { yes?: Step[]; no?: Step[] } };
export function scheduleSteps(
  type: unknown,
  steps: Step[]
): { path: string; message: string }[] {
  if (type !== 'time_based' || !Array.isArray(steps)) return [];
  return steps.flatMap((s) =>
    [
      'condition',
      'send_template',
      'add_tag',
      'remove_tag',
      'update_contact_field',
      'create_deal',
      'send_webhook',
    ].includes(s.step_type)
      ? [
          ...scheduleSteps(type, s.branches?.yes ?? []),
          ...scheduleSteps(type, s.branches?.no ?? []),
        ]
      : [
          {
            path: 'steps',
            message:
              'Scheduled runs support templates, tags, fields, deals, conditions and webhooks only.',
          },
        ]
  );
}
