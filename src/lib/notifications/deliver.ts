import { conversationHref, getNotificationPermission, readBrowserNotifyPref, truncateBody } from './browser-notify'
import type { Notification as Alert } from '@/types'

export function alertContent(row: Alert) {
  if (row.read_at || !row.id || !row.title?.trim()) return null
  return {
    title: row.title.trim(), body: truncateBody(row.body ?? ''), tag: 'alert:' + row.id,
    href: row.conversation_id ? conversationHref(row.conversation_id) : '/notifications',
  }
}

export async function desktopAlert(title: string, body: string, tag: string, href: string) {
  if (!readBrowserNotifyPref() || getNotificationPermission() !== 'granted') return
  const options = { body, tag, icon: '/icon', data: { href } }
  // Some mobile browsers require notifications to be displayed by a worker.
  if ('serviceWorker' in navigator) {
    try {
      const registered = await navigator.serviceWorker.register('/atira-alerts.js')
      const worker = registered.active ? registered : await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
      ])
      if (worker && readBrowserNotifyPref()) {
        await worker.showNotification(title, options)
        return
      }
    } catch { /* Fall back to the desktop constructor where supported. */ }
  }
  if (!readBrowserNotifyPref()) return
  const notice = new Notification(title, options)
  notice.onclick = () => { notice.close(); window.focus(); window.location.assign(href) }
}
