import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { widgetSnippet, type WidgetOptions } from './widget';
const options: WidgetOptions = {
  phone: '+91 99999 99999',
  color: '#08735b',
  side: 'right',
  label: '<script>Example</script>',
  message: 'Hello!',
  rules: [
    { path: '/help', message: 'Support' },
    { path: '/help/orders', message: 'Order question' },
  ],
};
it('rejects unsafe input and non HTTPS embeds', () => {
  for (const patch of [
    { color: 'url(bad)' },
    { phone: 'https://invalid.test' },
    { rules: [{ path: '/private?secret', message: 'test' }] },
  ]) {
    expect(
      widgetSnippet({ ...options, ...patch }, 'https://chat.atiralabs.com')
    ).toBeNull();
  }
  expect(widgetSnippet(options, 'http://example.com')).toBeNull();
});
it.each([
  ['/help/orders/123', 'Order question'],
  ['/help', 'Support'],
  ['/helper', 'Hello!'],
])(
  'keeps private page data out of the chat link for %s',
  (pathname, message) => {
    const snippet = widgetSnippet(options, 'https://chat.atiralabs.com')!;
    expect(snippet).not.toContain(options.label);
    const element = {
      style: {},
      addEventListener: () => {},
      href: '',
      textContent: '',
      referrerPolicy: '',
    };
    const document = {
      currentScript: {
        dataset: { atira: snippet.split('data-atira="')[1].split('"')[0] },
      },
      getElementById: () => null,
      createElement: () => element,
      body: { appendChild: () => {} },
    };
    runInNewContext(readFileSync('public/atira-chat.js', 'utf8'), {
      document,
      location: { pathname, search: '?token=private' },
      URL,
    });
    expect(element.textContent).toBe(options.label);
    expect(element.referrerPolicy).toBe('no-referrer');
    expect(element.href).toBe(
      'https://wa.me/919999999999?' +
        new URLSearchParams({ text: message }).toString()
    );
  }
);
