import type { RecipientSnapshot, SequenceDraft } from '@/models/sequence';

export function renderMessage(
  template: string,
  values: { firstName: string; companyName: string; eventName: string }
) {
  return template.replace(/{{\s*([^{}]+?)\s*}}/g, (_match, key: string) => {
    if (!Object.hasOwn(values, key) || !values[key as keyof typeof values]?.trim())
      throw new Error(`Missing personalization: ${key}`);
    return values[key as keyof typeof values];
  });
}
export function deduplicateRecipients(recipients: RecipientSnapshot[]) {
  return Array.from(
    new Map(
      recipients.map((recipient) => [
        recipient.email.trim().toLowerCase(),
        { ...recipient, email: recipient.email.trim().toLowerCase() },
      ])
    ).values()
  );
}
/** PostgreSQL row_to_json emits timestamp-without-time-zone values without Z. */
export function utcDatabaseTimestamp(value: string) {
  return new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : `${value}Z`).toISOString();
}
export function nextSendTime(
  after: Date,
  settings: Pick<SequenceDraft, 'timezone' | 'weekdays' | 'startHour' | 'endHour'>
): Date {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: settings.timezone,
    weekday: 'short',
    hour: '2-digit',
    hourCycle: 'h23',
  });
  const allowed = (date: Date) => {
    const parts = formatter.formatToParts(date);
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(
      parts.find((p) => p.type === 'weekday')!.value
    );
    const hour = Number(parts.find((p) => p.type === 'hour')!.value);
    return settings.weekdays.includes(day) && hour >= settings.startHour && hour < settings.endHour;
  };
  if (allowed(after)) return after;
  // Walk real UTC minutes rather than constructing ambiguous/nonexistent DST wall times.
  const cursor = new Date(Math.ceil(after.getTime() / 60000) * 60000);
  for (let i = 0; i <= 8 * 24 * 60; i++, cursor.setTime(cursor.getTime() + 60000))
    if (allowed(cursor)) return cursor;
  throw new Error('No available sending window');
}
export function renderStep(
  step: SequenceDraft['steps'][number],
  recipient: RecipientSnapshot,
  eventName: string
) {
  const values = { firstName: recipient.firstName, companyName: recipient.companyName, eventName };
  const subject = renderMessage(step.subject, values);
  if (/[\r\n\x00]/.test(subject) || subject.length > 998)
    throw new Error('Invalid personalized subject');
  return {
    subject,
    body: `${renderMessage(step.body, values)}\n\nTo stop these follow-ups, reply and let me know.`,
  };
}
