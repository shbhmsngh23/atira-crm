import { whatsAppChatLink } from './sender';
export type WidgetOptions = {
  phone: string;
  label: string;
  color: string;
  side: 'left' | 'right';
  message: string;
  rules: { path: string; message: string }[];
};
export function widgetSnippet(options: WidgetOptions, origin: string) {
  const url = whatsAppChatLink(options.phone);
  if (
    !url ||
    !/^#[0-9a-f]{6}$/i.test(options.color) ||
    !['left', 'right'].includes(options.side)
  )
    return null;
  const src = new URL('/atira-chat.js', origin);
  if (
    src.protocol !== 'https:' &&
    src.hostname !== 'localhost' &&
    src.hostname !== '127.0.0.1'
  )
    return null;
  const rules = options.rules.filter((r) => r.path && r.message);
  if (
    rules.length > 10 ||
    rules.some((r) => !/^\/[a-z0-9/_-]{0,90}$/i.test(r.path))
  )
    return null;
  const data = encodeURIComponent(
    JSON.stringify({ ...options, phone: new URL(url).pathname.slice(1), rules })
  );
  return (
    '<script defer src="' + src.href + '" data-atira="' + data + '"></script>'
  );
}
