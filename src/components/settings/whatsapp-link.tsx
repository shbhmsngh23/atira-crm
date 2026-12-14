'use client'
import { useState, useRef } from 'react'
import { QRCodeCanvas } from 'qrcode.react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { whatsAppChatLink } from '@/lib/whatsapp/sender'

export function WhatsAppLink({ phone, test }: { phone:string; test:boolean }) {
  const [message, setMessage] = useState('')
  const canvas = useRef<HTMLCanvasElement>(null)
  const link = whatsAppChatLink(phone, message)
  if (!link) return null
  async function copy(value: string) {
    try { await navigator.clipboard.writeText(value); toast.success('Copied') }
    catch { toast.error('Clipboard access is unavailable') }
  }
  function save() {
    if (!canvas.current) return
    const a = document.createElement('a')
    a.download = 'whatsapp-chat.png'
    a.href = canvas.current.toDataURL('image/png')
    a.click()
  }
  return <section className="rounded-xl border bg-card p-4 flex flex-wrap items-center gap-5">
    <QRCodeCanvas ref={canvas} value={link} marginSize={4} size={512} style={{ width:136, height:136 }} title="Start a WhatsApp chat" />
    <div className="min-w-0 flex-1 basis-64 space-y-2">
      <h3 className="text-sm font-semibold">{test ? 'Test chat link' : 'Start a WhatsApp chat'} · {phone}</h3>
      {test && <p className="text-xs text-muted-foreground">For verified testers only. Use a production number for customer links.</p>}
      <input className="w-full rounded-md border bg-background px-3 py-2 text-sm" aria-label="Prefilled WhatsApp message" placeholder="Optional opening message" maxLength={180} value={message} onChange={e=>setMessage(e.target.value)} />
      <a href={link} target="_blank" rel="noopener noreferrer" className="block truncate text-xs text-primary underline">{link}</a>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={()=>copy(link)}>Copy link</Button>
        <Button type="button" size="sm" variant="outline" onClick={save}>Download QR</Button>
        {!test && <Button type="button" size="sm" variant="outline" onClick={()=>copy('<a href="' + link + '" target="_blank" rel="noopener noreferrer">Chat on WhatsApp</a>')}>Copy website button</Button>}
      </div>
    </div>
  </section>
}
