'use client';
import { useState, useRef } from 'react';
import { widgetSnippet } from '@/lib/whatsapp/widget';
import { QRCodeCanvas } from 'qrcode.react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { whatsAppChatLink } from '@/lib/whatsapp/sender';

export function WhatsAppLink({
  phone,
  test,
}: {
  phone: string;
  test: boolean;
}) {
  const [message, setMessage] = useState('');
  const [label, setLabel] = useState('Chat on WhatsApp');
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [color, setColor] = useState('#08735b');
  const [rules, setRules] = useState([
    { path: '/pricing', message: 'I have a question about pricing.' },
  ]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const link = whatsAppChatLink(phone, message);
  if (!link) return null;
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success('Copied');
    } catch {
      toast.error('Clipboard access is unavailable');
    }
  }
  function save() {
    if (!canvas.current) return;
    const a = document.createElement('a');
    a.download = 'whatsapp-chat.png';
    a.href = canvas.current.toDataURL('image/png');
    a.click();
  }
  return (
    <section className="bg-card flex flex-wrap items-center gap-5 rounded-xl border p-4">
      <QRCodeCanvas
        ref={canvas}
        value={link}
        marginSize={4}
        size={512}
        style={{ width: 136, height: 136 }}
        title="Start a WhatsApp chat"
      />
      <div className="min-w-0 flex-1 basis-64 space-y-2">
        <h3 className="text-sm font-semibold">
          {test ? 'Test chat link' : 'Start a WhatsApp chat'} · {phone}
        </h3>
        {test && (
          <p className="text-muted-foreground text-xs">
            For verified testers only. Use a production number for customer
            links.
          </p>
        )}
        <input
          className="bg-background w-full rounded-md border px-3 py-2 text-sm"
          aria-label="Prefilled WhatsApp message"
          placeholder="Optional opening message"
          maxLength={180}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary block truncate text-xs underline"
        >
          {link}
        </a>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => copy(link)}>
            Copy link
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={save}>
            Download QR
          </Button>
          {!test && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                copy(
                  '<a href="' +
                    link +
                    '" target="_blank" rel="noopener noreferrer">Chat on WhatsApp</a>'
                )
              }
            >
              Copy website button
            </Button>
          )}
        </div>
      </div>
      {!test && (
        <details className="basis-full border-t pt-3">
          <summary className="cursor-pointer text-sm font-medium">
            Build a floating website button
          </summary>
          <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <label>
              Button label
              <input
                className="block w-full rounded border p-2"
                value={label}
                maxLength={50}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <div className="flex items-center gap-3">
              <input
                type="color"
                aria-label="Button colour"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
              <select
                className="bg-card rounded border p-2"
                aria-label="Button position"
                value={side}
                onChange={(e) =>
                  setSide(e.target.value === 'left' ? 'left' : 'right')
                }
              >
                <option value="right">Bottom right</option>
                <option value="left">Bottom left</option>
              </select>
            </div>
          </div>
          <p className="text-muted-foreground my-3 text-xs">
            Choose a greeting by page. The most specific matching path wins.
            Other pages use the opening message above. Visitors choose whether
            to send it.
          </p>
          {rules.map((rule, i) => (
            <div key={i} className="my-2 flex flex-wrap gap-2">
              <input
                className="w-28 rounded border p-2 text-xs"
                aria-label="Page path"
                placeholder="/support"
                maxLength={90}
                value={rule.path}
                onChange={(e) =>
                  setRules(
                    rules.map((r, j) =>
                      i === j ? { ...r, path: e.target.value } : r
                    )
                  )
                }
              />
              <input
                className="min-w-32 flex-1 rounded border p-2 text-xs"
                aria-label="Page greeting"
                placeholder="Message"
                maxLength={180}
                value={rule.message}
                onChange={(e) =>
                  setRules(
                    rules.map((r, j) =>
                      i === j ? { ...r, message: e.target.value } : r
                    )
                  )
                }
              />
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setRules(rules.filter((_, j) => i !== j))}
              >
                Remove
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={rules.length >= 10}
              onClick={() => setRules([...rules, { path: '', message: '' }])}
            >
              Add page
            </Button>
            <Button
              size="sm"
              onClick={() => {
                const snippet = widgetSnippet(
                  { phone, label, color, side, message, rules },
                  window.location.origin
                );
                if (
                  !snippet ||
                  rules.some((r) => !r.path || !r.message.trim()) ||
                  new Set(rules.map((r) => r.path)).size !== rules.length
                )
                  return toast.error(
                    'Enter a unique path such as /pricing and a greeting for each page.'
                  );
                void copy(snippet);
              }}
            >
              Copy embed code
            </Button>
          </div>
          <p className="text-muted-foreground mt-2 text-xs">
            Paste the script before the closing body tag. Your site must allow
            scripts from this CRM domain.
          </p>
        </details>
      )}
    </section>
  );
}
