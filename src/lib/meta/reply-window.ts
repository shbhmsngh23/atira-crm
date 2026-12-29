export function humanAgentRequired(ageMs: number, automated: boolean, approved: boolean) {
  const day = 86400000
  if (!Number.isFinite(ageMs) || ageMs < 0) throw new Error('Invalid customer message timestamp')
  if (ageMs < day) return false
  if (ageMs >= 7 * day) throw new Error('The seven-day support window has closed. Wait for a new customer message.')
  if (automated) throw new Error('Automated replies require a customer message within 24 hours.')
  if (!approved) throw new Error('Replies after 24 hours require Meta Human Agent approval.')
  return true
}

export function humanAgentEnabled(threadId: string) {
  return process.env.META_HUMAN_AGENT_APPROVED === 'true' ||
    (!!threadId && threadId === process.env.META_HUMAN_AGENT_TEST_THREAD)
}
