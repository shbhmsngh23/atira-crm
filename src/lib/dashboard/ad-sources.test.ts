import { expect, it } from 'vitest';
import { adCsv } from './ad-sources';
it('exports long ad references without losing digits, personal identifiers or spreadsheet expressions', () => {
  const row = {
    ad_id: '1234567890123456789012',
    distinct_chats: 2,
    inbound_messages: 3,
    last_seen: '2026-12-31T00:00:00Z',
    recent_chat: 'private',
  };
  const csv = adCsv([
    row,
    { ...row, ad_id: '=TEST' },
    { ...row, distinct_chats: -1 },
  ]);
  expect(csv.split('\r\n')).toHaveLength(2);
  expect(csv).toContain(
    'Ad 1234567890123456789012,2,3,2026-12-31T00:00:00.000Z'
  );
  expect(csv).not.toMatch(/private|TEST/);
});
