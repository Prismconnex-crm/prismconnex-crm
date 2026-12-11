import type { NotificationDTO } from '@/models/notification';
export type NotificationCursor = { since: number; seen: string[] };
export function detectNotificationArrivals(previous: NotificationCursor | undefined, items: NotificationDTO[]) {
  const valid = items.filter(item => Number.isFinite(Date.parse(item.createdAt)));
  const since = Math.max(previous?.since ?? 0, ...valid.map(item => Date.parse(item.createdAt)));
  const arrivals = previous ? valid.filter(item => !item.readAt && Date.parse(item.createdAt) >= previous.since && !previous.seen.includes(item.id)).reverse() : [];
  return { arrivals, cursor: { since, seen: Array.from(new Set([...items.map(item => item.id), ...(previous?.seen ?? [])])).slice(0, 500) } };
}
