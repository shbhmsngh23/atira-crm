// Only explicit provider rejections may be retried automatically. Transport
// failures can mean that Meta accepted a message before the response was lost.
export const retryMinutes = [2, 8, 30] as const;

export function nextRetry(attempts: number, now = Date.now()) {
  if (!Number.isInteger(attempts) || attempts < 0 || attempts >= retryMinutes.length) return null;
  return {
    retry_count: attempts + 1,
    retry_after: new Date(now + retryMinutes[attempts] * 60_000).toISOString(),
  };
}

export interface DeliveryState {
  error_message?: string | null;
  dispatch_started_at?: string | null;
  whatsapp_message_id?: string | null;
  sent_at?: string | null;
  retry_after?: string | null;
}

export function readyForDelivery(row: DeliveryState, now = Date.now()) {
  return row.error_message !== 'Broadcast opt-out' && row.error_message !== 'Spam restriction' &&
    !row.dispatch_started_at && !row.whatsapp_message_id && !row.sent_at &&
    (!row.retry_after || Date.parse(row.retry_after) <= now);
}
