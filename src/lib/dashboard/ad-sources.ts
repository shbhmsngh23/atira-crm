type Row = {
  ad_id: string;
  distinct_chats: number;
  inbound_messages: number;
  last_seen: string;
};
export function adCsv(rows: Row[]) {
  const lines = [
    'Ad reference,Distinct chats,Inbound referrals,Last seen (UTC)',
  ];
  for (const row of rows) {
    if (
      !/^\d{1,30}$/.test(row.ad_id) ||
      ![row.distinct_chats, row.inbound_messages].every(
        (n) => Number.isSafeInteger(n) && n >= 0
      ) ||
      !Number.isFinite(Date.parse(row.last_seen))
    )
      continue;
    // A text prefix prevents spreadsheets rounding long Meta IDs.
    lines.push(
      [
        'Ad ' + row.ad_id,
        row.distinct_chats,
        row.inbound_messages,
        new Date(row.last_seen).toISOString(),
      ].join(',')
    );
  }
  return lines.join('\r\n');
}
