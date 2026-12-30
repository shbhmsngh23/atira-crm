type Change = { conversation_id: string; created_at: string; mode: string };
export function handovers(rows: Change[]) {
  const pending = new Map<string, number>();
  const waits: number[] = [];
  let requests = 0,
    resolutions = 0;
  for (const row of rows) {
    const timestamp = Date.parse(row.created_at);
    if (!Number.isFinite(timestamp)) continue;
    if (row.mode === 'Awaiting human') {
      if (!pending.has(row.conversation_id)) {
        requests++;
        pending.set(row.conversation_id, timestamp);
      }
      continue;
    }
    if (row.mode === 'Resolved') resolutions++;
    const start = pending.get(row.conversation_id);
    if (start !== undefined && row.mode === 'Human agent' && timestamp >= start)
      waits.push(timestamp - start);
    pending.delete(row.conversation_id);
  }
  waits.sort((a, b) => a - b);
  const i = Math.floor(waits.length / 2);
  return {
    requests,
    assigned: waits.length,
    resolutions,
    medianMinutes: waits.length
      ? Math.round(
          (waits[i] + waits[Math.floor((waits.length - 1) / 2)]) / 120000
        )
      : null,
  };
}
