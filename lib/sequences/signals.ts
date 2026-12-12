/**
 * Pure rules for engagement signals read from the sender's mailbox and the
 * workspace calendar. Anything a provider cannot tell us stays `null`
 * (unknown) and is never treated as a confirmed event.
 */

export type IncomingMessage = { subject: string; headers: Record<string, string> };
export type ReplySignal = { replied: boolean; autoReplyOnly: boolean };

const AUTO_SUBJECT = /^(automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (?:the )?office|ooo\b|abwesenheit|absence|réponse automatique|respuesta automática|risposta automatica|resposta automática|afwezig)/i;

/** RFC 3834 headers first; the subject pattern is a fallback for providers that strip them. */
export function isAutoReply(message: IncomingMessage): boolean {
  const h = Object.fromEntries(Object.entries(message.headers).map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]));
  if (h['auto-submitted'] && h['auto-submitted'] !== 'no') return true;
  // X-Auto-Response-Suppress is deliberately ignored: Outlook sets it on ordinary mail too.
  if ('x-autoreply' in h || 'x-autorespond' in h) return true;
  if (h['precedence'] === 'auto_reply') return true;
  return AUTO_SUBJECT.test(message.subject.trim());
}

/** A person "replied" when at least one incoming message is not an auto-reply. */
export function classifyIncoming(messages: IncomingMessage[]): ReplySignal {
  if (!messages.length) return { replied: false, autoReplyOnly: false };
  const human = messages.some((m) => !isAutoReply(m));
  return { replied: human, autoReplyOnly: !human };
}

/**
 * Whether a run should treat the person as having replied, given the
 * sequence's out-of-office policy.
 */
export function countsAsReply(signal: ReplySignal, autoReplies: 'stop' | 'continue') {
  return signal.replied || (signal.autoReplyOnly && autoReplies === 'stop');
}

/** Stable A/B assignment: the same recipient always gets the same variant of a step. */
export function variantFor(recipientId: string, enrollment: number, nodeId: string): 'A' | 'B' {
  let hash = 2166136261;
  for (const ch of `${recipientId}:${enrollment}:${nodeId}`) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2 === 0 ? 'A' : 'B';
}

// ─── Event time ──────────────────────────────────────────────────────────────

/** Offset of `timeZone` from UTC at `instant`, in minutes. */
function zoneOffsetMinutes(instant: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - instant.getTime()) / 60000);
}

/**
 * The instant of `hour`:00 on (event date + offsetDays) in `timeZone`.
 * Computed twice so a DST change between the guess and the answer is handled.
 */
export function eventTouchTime(eventDate: string, offsetDays: number, hour: number, timeZone: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(eventDate);
  if (!match) throw new Error('Invalid event date');
  const wallClock = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + offsetDays, hour, 0, 0);
  let instant = wallClock - zoneOffsetMinutes(new Date(wallClock), timeZone) * 60000;
  instant = wallClock - zoneOffsetMinutes(new Date(instant), timeZone) * 60000;
  return new Date(instant);
}
