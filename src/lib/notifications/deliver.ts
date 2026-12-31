import { desktopContent, deviceSnapshot, parseDevice } from './device'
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
  const content = desktopContent(title, body, tag, parseDevice(deviceSnapshot()), new Date())
  if (!content) return
  const options = { body: content.body, tag, icon: '/icon', data: { href } }
  // Some mobile browsers require notifications to be displayed by a worker.
  if ('serviceWorker' in navigator) {
    try {
      const registered = await navigator.serviceWorker.register('/atira-alerts.js')
      const worker = registered.active ? registered : await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>(resolve => setTimeout(() => resolve(null), 4000)),
      ])
      if (worker && readBrowserNotifyPref()) {
        await worker.showNotification(content.title, options)
        return
      }
    } catch { /* Fall back to the desktop constructor where supported. */ }
  }
  if (!readBrowserNotifyPref()) return
  const notice = new Notification(content.title, options)
  notice.onclick = () => { notice.close(); window.focus(); window.location.assign(href) }
}

export function deliveryFailure(row: Record<string, unknown>, previous: Record<string, unknown>) {
  if (row.status !== 'failed' || previous.status === 'failed' ||
    !['agent','bot'].includes(String(row.sender_type)) ||
    typeof row.conversation_id !== 'string' || !row.id) return null
  return {
    title: 'Message delivery failed', body: 'Open the conversation to check delivery before retrying.',
    tag: 'failure:' + row.id, href: conversationHref(row.conversation_id),
  }
}
