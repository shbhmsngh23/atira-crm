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
it('masks nested phone fields and numeric contact labels, preserving IDs and message text', () => {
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
      content_text: data[0].content_text,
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
