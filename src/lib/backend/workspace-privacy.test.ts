import { expect, it } from 'vitest';
import {
  trustedClientIp,
  redactPhones,
  maskedNumber,
} from './workspace-privacy';

it('takes the ALB peer only in explicitly trusted mode', () => {
  expect(trustedClientIp('192.0.2.5, 198.51.100.1', 'alb-append')).toBe(
    '198.51.100.1'
  );
  expect(trustedClientIp('::1, 2001:db8::1', 'alb-append')).toBe('2001:db8::1');
  expect(trustedClientIp('192.0.2.5', undefined)).toBeNull();
  for (const bad of [
    null,
    '',
    '127.0.0.1,',
    'localhost',
    'fe80::1%en0',
    '192.0.2.1:4500',
    '192.0.2.0/24',
  ])
    expect(trustedClientIp(bad, 'alb-append')).toBeNull();
});
it('masks nested phone fields and numeric contact labels, including message text while preserving IDs', () => {
  const person = {
    phone: '+91 99999 12345',
    name: '9999912345',
    id: '9999912345',
  };
  const data = [
    {
      contact: person,
      content_text: 'order 9999912345',
      phone_number_id: '9999912345',
    },
  ];
  expect(redactPhones(data)).toEqual([
    {
      contact: { phone: '••••••2345', name: '••••••2345', id: person.id },
      content_text: 'order ••••••2345',
      phone_number_id: data[0].phone_number_id,
    },
  ]);
  expect(maskedNumber('123')).toBe('••••••');
  expect(maskedNumber('')).toBe('');
});

it('applies structured masking to explicit phone aliases in embedded selections', async () => {
  const { phoneAliases } = await import('./workspace-privacy');
  const aliases = phoneAliases([
    'id,contact:contacts("office number":phone,cell:mobile,phone_number_id)',
  ]);
  expect(
    redactPhones(
      {
        contact: {
          'office number': '+15551234567',
          cell: '15551234567',
          phone_number_id: '1234567',
        },
      },
      aliases
    )
  ).toEqual({
    contact: {
      'office number': '••••••4567',
      cell: '••••••4567',
      phone_number_id: '1234567',
    },
  });
});
it('covers notifications, notes, CSV inputs, custom fields, arrays, numeric fields and links', () => {
  const result = redactPhones({
    body: 'Reach me at +1 (555) 000-1234',
    notes: ['tel:15550001234', 'wa.me/15550001234'],
    custom: { callbackPhone: 15550001234, cell: '555-000-1234' },
    to: '%2B1%20555%20000%201234',
    phoneNumbers: ['123', '15550001234'],
  });
  expect(result).toEqual({
    body: 'Reach me at ••••••1234',
    notes: ['tel:••••••1234', 'wa.me/••••••1234'],
    custom: { callbackPhone: '••••••1234', cell: '••••••1234' },
    to: '••••••1234',
    phoneNumbers: ['••••••', '••••••1234'],
  });
  expect(redactPhones(result)).toEqual(result);
});
it('preserves timestamps and UUIDs used by reporting and navigation', () => {
  const row = {
    created_at: '2026-01-31T23:00:00.000Z',
    conversation_id: '12345678-1111-2222-3333-444444444444',
  };
  expect(redactPhones(row)).toEqual(row);
});
it('masks international digits and normalized phone aliases', async () => {
  const { phoneAliases } = await import('./workspace-privacy');
  expect(
    redactPhones(
      { note: 'call ९८७६५४३२१०', id: '15550001234' },
      phoneAliases(['id:contact_phone'])
    )
  ).toEqual({ note: 'call ••••••3210', id: '••••••1234' });
});
it('preserves signed profile pictures and masks normalized phone aliases',async()=>{
 const {phoneAliases}=await import('./workspace-privacy')
 const avatar_url='https://media.fbcdn.net/12345678901234/avatar.jpg'
 expect(redactPhones({avatar_url,id:'12345678901234'},phoneAliases(['id:phone_normalized']))).toEqual({avatar_url,id:'••••••1234'})
})
