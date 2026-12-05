import { describe, expect, it } from 'vitest';
import { SequenceDraftSchema } from '@/models/sequence';
import {
  renderMessage,
  nextSendTime,
  deduplicateRecipients,
  utcDatabaseTimestamp,
} from '@/lib/sequences/workflow';

const draft = {
  name: 'Follow-up',
  provider: 'gmail',
  eventName: 'Expo',
  timezone: 'Asia/Kolkata',
  startHour: 9,
  endHour: 17,
  weekdays: [1, 2, 3, 4, 5],
  dailyLimit: 20,
  steps: [{ waitDays: 0, subject: 'Hello {{firstName}}', body: 'Meet at {{eventName}}' }],
  recipients: [{ kind: 'lead', id: 'l1' }],
};
describe('sequence workflow', () => {
  it('treats timezone-free database JSON timestamps as UTC', () => {
    expect(utcDatabaseTimestamp('2026-12-01T09:30:00')).toBe('2026-12-01T09:30:00.000Z');
    expect(utcDatabaseTimestamp('2026-12-01T09:30:00Z')).toBe('2026-12-01T09:30:00.000Z');
  });
  it('validates windows, timezones, steps and recipient bounds', () => {
    expect(SequenceDraftSchema.safeParse(draft).success).toBe(true);
    for (const patch of [
      { timezone: 'bad' },
      { endHour: 8 },
      { weekdays: [] },
      { steps: [] },
      { dailyLimit: 501 },
      { steps: [{ waitDays: 0, subject: 'bad\r\nBCC: a@b.com', body: 'hello' }] },
    ])
      expect(SequenceDraftSchema.safeParse({ ...draft, ...patch }).success).toBe(false);
  });
  it('renders known fields and refuses missing or unknown placeholders', () => {
    expect(
      renderMessage('Hi {{firstName}} at {{companyName}}', {
        firstName: 'Ana',
        companyName: 'Acme',
        eventName: '',
      })
    ).toBe('Hi Ana at Acme');
    expect(() =>
      renderMessage('{{eventName}}', { firstName: '', companyName: '', eventName: '' })
    ).toThrow(/eventName/);
    expect(() =>
      renderMessage('{{secret}}', { firstName: 'Ana', companyName: '', eventName: '' })
    ).toThrow(/secret/);
  });
  it('deduplicates case-insensitive addresses', () => {
    const a = {
      email: 'ANA@example.com',
      firstName: 'Ana',
      companyName: '',
      sourceId: '1',
      kind: 'lead' as const,
    };
    expect(
      deduplicateRecipients([a, { ...a, email: 'ana@example.com', sourceId: '2' }])
    ).toHaveLength(1);
  });
  it('moves weekend mail to Monday in the selected timezone', () => {
    expect(nextSendTime(new Date('2026-12-05T05:00:00Z'), draft).toISOString()).toBe(
      '2026-12-07T03:30:00.000Z'
    );
  });
  it('honors an inclusive start and exclusive end, retaining in-window time', () => {
    expect(nextSendTime(new Date('2026-12-07T04:01:33Z'), draft).toISOString()).toBe(
      '2026-12-07T04:01:33.000Z'
    );
    expect(nextSendTime(new Date('2026-12-07T11:30:00Z'), draft).toISOString()).toBe(
      '2026-12-08T03:30:00.000Z'
    );
  });
  it('handles a daylight-saving transition using local sending hours', () => {
    expect(
      nextSendTime(new Date('2027-03-13T23:00:00Z'), {
        ...draft,
        timezone: 'America/New_York',
        weekdays: [0],
      }).toISOString()
    ).toBe('2027-03-14T13:00:00.000Z');
  });
});
