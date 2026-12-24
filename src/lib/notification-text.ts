import { buildAnnouncementFromRecord } from "@/domain/closed-sale";

/**
 * Display text for a notification row (bell dropdown + notifications page).
 *
 * Most topics carry a pre-rendered `message` in the payload; support replies
 * fall back to `subject`, and some topics use `title`. A `closed_sale.closed`
 * outbox row deliberately carries only the three safe announcement fields
 * (`first_name`, `policy_type`, `carrier`) and no message, so it is rendered
 * with the same canonical formatter as the public feed / side notice instead
 * of showing the raw topic key.
 */
export interface NotificationTextInput {
  topic: string;
  payload?: Record<string, unknown> | null;
}

export function notificationMessage(notification: NotificationTextInput): string {
  const payload = notification.payload ?? {};
  if (notification.topic === "closed_sale.closed") {
    const announcement = buildAnnouncementFromRecord(payload);
    if (announcement) return announcement;
  }
  const message = payload.message ?? payload.subject ?? payload.title;
  if (typeof message === "string" && message.trim()) return message;
  return notification.topic;
}

export function notificationSummary(notification: NotificationTextInput, maxLength = 80): string {
  const text = notificationMessage(notification);
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}
