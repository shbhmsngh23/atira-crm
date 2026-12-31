export const deviceKey = 'atira.desktop.v1'
export const defaults = { quiet: false, start: '22:00', end: '08:00', private: false }
export type Preferences = typeof defaults
const valid = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s)

export function deviceSnapshot() {
  try { return window.localStorage.getItem(deviceKey) } catch { return null }
}

export function parseDevice(raw: string | null) {
  try {
    const v = JSON.parse(raw || '{}')
    return {
      quiet: v.quiet === true, private: v.private === true,
      start: valid(v.start) ? v.start : defaults.start,
      end: valid(v.end) ? v.end : defaults.end,
    }
  } catch { return defaults }
}

export function desktopContent(title: string, body: string, tag: string, prefs: Preferences, now: Date) {
  const time = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
  const { start, end } = prefs
  const muted = start < end ? time >= start && time < end : time >= start || time < end
  if (tag !== 'atira-test' && prefs.quiet && muted) return null
  return prefs.private ? { title: 'Atira CRM', body: tag === 'atira-test' ? 'Test notification' : 'New activity' } : { title, body }
}
