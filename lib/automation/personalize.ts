import type { EngineLead } from '@/models/automation';

export const PERSONALIZATION_VARIABLES = [
  'FirstName', 'LastName', 'FullName', 'CompanyName', 'JobTitle', 'Industry',
  'EventName', 'EventDate', 'Location', 'SalesRepName',
] as const;
/** Sequence emails also know who sends them and where to book a meeting. */
export const SEQUENCE_PERSONALIZATION_VARIABLES = [...PERSONALIZATION_VARIABLES, 'SenderName', 'MeetingLink'] as const;
export type PersonalizationVariable = (typeof PERSONALIZATION_VARIABLES)[number];

function values(lead: EngineLead): Record<PersonalizationVariable | 'SenderName' | 'MeetingLink', string> {
  const full = (lead.fullName ?? '').trim();
  const space = full.indexOf(' ');
  const extra = lead.extra ?? {};
  return {
    FirstName: space === -1 ? full : full.slice(0, space),
    LastName: space === -1 ? '' : full.slice(space + 1).trim(),
    FullName: full,
    CompanyName: lead.companyName ?? '',
    JobTitle: lead.jobTitle ?? '',
    Industry: extra.Industry ?? '',
    EventName: extra.EventName ?? '',
    EventDate: extra.EventDate ?? '',
    Location: extra.Location ?? lead.country ?? '',
    SalesRepName: lead.ownerName ?? '',
    SenderName: extra.SenderName ?? lead.ownerName ?? '',
    MeetingLink: extra.MeetingLink ?? '',
  };
}

/**
 * Replaces {{Variable}} placeholders. A blank value uses its fallback; with no
 * fallback the placeholder stays and is reported in `missing`, so callers that
 * send mail can refuse rather than email "Hi ,".
 */
export function renderTemplate(text: string, lead: EngineLead, fallbacks: Record<string, string> = {}) {
  const known = values(lead);
  const missing: string[] = [];
  const rendered = text.replace(/{{\s*([A-Za-z]+)\s*}}/g, (match, key: string) => {
    const value = (known as Record<string, string>)[key]?.trim() || fallbacks[key]?.trim();
    if (value) return value;
    if (!missing.includes(key)) missing.push(key);
    return match;
  });
  return { text: rendered, missing };
}
