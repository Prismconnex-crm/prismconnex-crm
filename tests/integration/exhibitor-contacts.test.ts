import { describe, expect, it } from 'vitest';
import {
  AB_STUDIOS_EXHIBITOR,
  CONTACTS_TABLE_EXHIBITOR,
  CONTACT_COLUMNS,
  LINKEDIN_MESSAGE_LINKS,
  buildContactRows,
  messageActionFor,
  safeLinkedInMessageUrl,
  linkedInIdentity,
  profileHandleNames,
  safeLinkedInUrl,
  usesContactsTable,
  type ExhibitorContactFields,
  type StoredContact,
} from '@/lib/exhibitors/exhibitor-contacts';
import { AB_STUDIOS_CONTACTS } from '@/scripts/exhibitors/import-ab-studios-contacts.mjs';

const exhibitor: ExhibitorContactFields = {
  name: '4Matrix',
  firstName: 'Chris',
  lastName: 'Smith',
  designation: 'Development Manager',
  email: 'chris@4matrix.com',
  personLinkedInUrl: 'https://uk.linkedin.com/in/cjsmith87',
  companyLinkedInUrl: 'https://www.linkedin.com/company/4matrix',
};

const stored = (fullName: string, extra: Partial<StoredContact> = {}): StoredContact => ({
  id: fullName.toLowerCase().replace(/\s+/g, '_'),
  fullName,
  jobTitle: null,
  email: null,
  phone: null,
  linkedinUrl: null,
  ...extra,
});

describe('exhibitor contacts table — scope', () => {
  it('applies only to the exact 4Matrix row at BETT 2027', () => {
    expect(usesContactsTable({ id: 'b009fb82-f4f2-41a8-9599-d90267957638', eventSlug: 'bett-show-london-2027-01-20' })).toBe(true);
    expect(CONTACTS_TABLE_EXHIBITOR.eventSlug).toBe('bett-show-london-2027-01-20');
  });

  it('does not apply to any other BETT exhibitor', () => {
    expect(usesContactsTable({ id: 'some-other-bett-exhibitor', eventSlug: 'bett-show-london-2027-01-20' })).toBe(false);
  });

  it('does not apply to the same id under another event, nor to a missing exhibitor', () => {
    expect(usesContactsTable({ id: CONTACTS_TABLE_EXHIBITOR.id, eventSlug: 'bett-show-london-2028-01-19' })).toBe(false);
    expect(usesContactsTable(null)).toBe(false);
  });
});

describe('exhibitor contacts table — rows', () => {
  it('keeps the agreed column order, without First/Last Name', () => {
    expect(CONTACT_COLUMNS).toEqual([
      'Full Name', 'Contact LinkedIn', 'Company', 'Company LinkedIn', 'Job Title', 'Email ID', 'Mobile Number', 'Country',
    ]);
  });

  it('lists a person in both sources once — same LinkedIn profile on a different LinkedIn host', () => {
    const rows = buildContactRows(exhibitor, [
      stored('Chris Smith', { jobTitle: 'Development Manager', email: 'chris@4matrix.com', linkedinUrl: 'https://www.linkedin.com/in/cjsmith87' }),
      stored('Julie Tanner', { jobTitle: 'Support Consultant', email: 'julie@4matrix.com', linkedinUrl: 'https://www.linkedin.com/in/julie-tanner-1b5702372' }),
    ]);
    expect(rows.map((row) => row.fullName)).toEqual(['Chris Smith', 'Julie Tanner']);
    expect(rows[0].contactLinkedInUrl).toBe('https://www.linkedin.com/in/cjsmith87');
  });

  it('also treats the same email as the same person', () => {
    const rows = buildContactRows({ ...exhibitor, personLinkedInUrl: null }, [stored('Chris Smith', { email: 'CHRIS@4matrix.com' })]);
    expect(rows).toHaveLength(1);
    expect(rows[0].jobTitle).toBe('Development Manager');
  });

  it("adds the exhibitor's own contact when no stored contact matches, without the company switchboard as mobile", () => {
    const rows = buildContactRows(exhibitor, [stored('Godwin Ngaju', { email: 'godwin@4matrix.com' })]);
    expect(rows.map((row) => row.fullName)).toEqual(['Chris Smith', 'Godwin Ngaju']);
    expect(rows[0]).toMatchObject({ mobile: null, country: null });
  });

  it('gives every row the company and the stored company LinkedIn; missing mobile and country stay empty', () => {
    const [row] = buildContactRows({ ...exhibitor, firstName: null, lastName: null, email: null, personLinkedInUrl: null }, [
      stored('Indrani Gajjarapu', { linkedinUrl: 'https://www.linkedin.com/in/indrani-gajjarapu' }),
    ]);
    expect(row).toMatchObject({
      fullName: 'Indrani Gajjarapu',
      company: '4Matrix',
      companyLinkedInUrl: 'https://www.linkedin.com/company/4matrix',
      contactLinkedInUrl: 'https://www.linkedin.com/in/indrani-gajjarapu',
      mobile: null,
      country: null,
    });
  });

  it('never links to a non-LinkedIn or non-http address', () => {
    expect(safeLinkedInUrl('javascript:alert(1)')).toBeNull();
    expect(safeLinkedInUrl('https://linkedin.com.evil.example/in/x')).toBeNull();
    expect(safeLinkedInUrl('https://uk.linkedin.com/in/cjsmith87')).toBe('https://uk.linkedin.com/in/cjsmith87');
    expect(linkedInIdentity('https://uk.linkedin.com/in/CJSmith87/?trk=x')).toBe('/in/cjsmith87');
  });

  it('shows the stored mobile and country of each contact as they are', () => {
    const rows = buildContactRows({ ...exhibitor, firstName: null, lastName: null, email: null, personLinkedInUrl: null }, [
      stored('Hassan Yaqoob', { phone: '+44 20 3475 4463', location: 'Malaysia' }),
      stored('Julie Tanner', { phone: '+44 20 3475 4463', location: 'United Kingdom' }),
    ]);
    expect(rows.map((row) => [row.fullName, row.mobile, row.country])).toEqual([
      ['Hassan Yaqoob', '+44 20 3475 4463', 'Malaysia'],
      ['Julie Tanner', '+44 20 3475 4463', 'United Kingdom'],
    ]);
  });

  const chrisProfile = 'https://www.linkedin.com/in/cjsmith87';
  const verifiedUrl = 'https://www.linkedin.com/messaging/compose/?recipient=ACoAAexample0001';

  it('opens only a verified message link stored for that exact contact and profile', () => {
    const links = { cc_4matrix_chris_smith: { profile: '/in/cjsmith87', status: 'message' as const, url: verifiedUrl, verifiedAt: '2026-11-12' } };
    expect(messageActionFor('cc_4matrix_chris_smith', chrisProfile, links)).toEqual({ state: 'available', url: verifiedUrl });
    // Another contact never borrows Chris's link…
    expect(messageActionFor('cc_4matrix_julie_tanner', 'https://www.linkedin.com/in/julie-tanner-1b5702372', links)).toEqual({ state: 'unverified' });
    // …even when the entry is filed under their key but names Chris's profile.
    const misfiled = { cc_4matrix_julie_tanner: links.cc_4matrix_chris_smith };
    expect(messageActionFor('cc_4matrix_julie_tanner', 'https://www.linkedin.com/in/julie-tanner-1b5702372', misfiled)).toEqual({ state: 'unverified' });
  });

  it('keeps the envelope disabled for a recorded Premium/InMail restriction, a non-messaging URL or no entry', () => {
    expect(messageActionFor('cc_4matrix_chris_smith', chrisProfile, { cc_4matrix_chris_smith: { profile: '/in/cjsmith87', status: 'premium-required', verifiedAt: '2026-11-12' } })).toEqual({ state: 'premium-required' });
    expect(messageActionFor('cc_4matrix_chris_smith', chrisProfile, { cc_4matrix_chris_smith: { profile: '/in/cjsmith87', status: 'message', url: chrisProfile, verifiedAt: '2026-11-12' } })).toEqual({ state: 'unverified' });
    expect(messageActionFor('cc_4matrix_chris_smith', chrisProfile, {})).toEqual({ state: 'unverified' });
    expect(messageActionFor('toString', chrisProfile, {})).toEqual({ state: 'unverified' });
  });

  it('accepts only https www.linkedin.com/messaging addresses as message links', () => {
    expect(safeLinkedInMessageUrl(verifiedUrl)).toBe(verifiedUrl);
    expect(safeLinkedInMessageUrl('https://www.linkedin.com/in/cjsmith87')).toBeNull();
    expect(safeLinkedInMessageUrl('https://www.linkedin.com/')).toBeNull();
    expect(safeLinkedInMessageUrl('http://www.linkedin.com/messaging/compose/')).toBeNull();
    expect(safeLinkedInMessageUrl('https://www.linkedin.com.evil.example/messaging/x')).toBeNull();
    expect(safeLinkedInMessageUrl('javascript:alert(1)')).toBeNull();
  });

  it('starts with all six 4Matrix envelopes disabled (no verified links yet)', () => {
    expect(Object.keys(LINKEDIN_MESSAGE_LINKS)).toHaveLength(0);
    const names = ['Chris Smith', 'Godwin Ngaju', 'Hassan Yaqoob', 'Indrani Gajjarapu', 'Joel Spencer', 'Julie Tanner'];
    const rows = buildContactRows({ ...exhibitor, firstName: null, lastName: null, email: null, personLinkedInUrl: null },
      names.map((name) => stored(name, { id: 'cc_4matrix_' + name.toLowerCase().replace(/\s+/g, '_'), linkedinUrl: 'https://www.linkedin.com/in/' + name.split(' ')[0].toLowerCase() })));
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.message).toEqual({ state: 'unverified' });
      expect(row.contactLinkedInUrl).toMatch(/^https:\/\/www\.linkedin\.com\/in\//);
    }
  });

  it('shows nothing when there is no contact at all', () => {
    expect(buildContactRows({ ...exhibitor, firstName: null, lastName: null, email: null, personLinkedInUrl: null }, [])).toEqual([]);
  });
});

describe('exhibitor contacts table — AB Studios (BETT 2027)', () => {
  const abExhibitor: ExhibitorContactFields = {
    name: 'AB Studios',
    firstName: 'Zoe',
    lastName: 'Ballin',
    designation: 'Director of Sales and Marketing',
    email: 'zoe@abstudios.com',
    personLinkedInUrl: 'https://www.linkedin.com/in/zoe-kurtz/',
    companyLinkedInUrl: 'https://www.linkedin.com/company/abstudioseducation/',
  };
  const fromSheet = (): StoredContact[] =>
    AB_STUDIOS_CONTACTS.map(({ id, fullName, jobTitle, email, phone, location, linkedinUrl }) => ({
      id, fullName, jobTitle, email, phone, location, linkedinUrl,
    }));

  it('applies to the exact AB Studios row at BETT 2027 and still to 4Matrix', () => {
    expect(usesContactsTable(AB_STUDIOS_EXHIBITOR)).toBe(true);
    expect(usesContactsTable({ id: AB_STUDIOS_EXHIBITOR.id, eventSlug: 'bett-show-london-2028-01-19' })).toBe(false);
    expect(usesContactsTable(CONTACTS_TABLE_EXHIBITOR)).toBe(true);
  });

  it('maps every sheet row once, with placeholders and blanks left empty', () => {
    expect(AB_STUDIOS_CONTACTS).toHaveLength(9);
    expect(new Set(AB_STUDIOS_CONTACTS.map((c) => c.id)).size).toBe(9);
    expect(AB_STUDIOS_CONTACTS.find((c) => c.fullName === 'Rt Ferrell')?.phone).toBeNull();
    expect(AB_STUDIOS_CONTACTS.every((c) => c.location === 'United States' && c.email === null)).toBe(true);
  });

  it("lists the directory's Zoe Ballin (/in/zoe-kurtz) and the sheet's Zoe Kurtz once, with her LinkedIn and email", () => {
    const rows = buildContactRows(abExhibitor, fromSheet());
    expect(rows).toHaveLength(9);
    expect(rows.filter((row) => row.fullName.startsWith('Zoe'))).toEqual([
      expect.objectContaining({
        fullName: 'Zoe Kurtz',
        contactLinkedInUrl: 'https://www.linkedin.com/in/zoe-kurtz/',
        email: 'zoe@abstudios.com',
        jobTitle: 'Director of Sales and Marketing',
        country: 'United States',
      }),
    ]);
    for (const row of rows) {
      expect(row.company).toBe('AB Studios');
      expect(row.companyLinkedInUrl).toBe('https://www.linkedin.com/company/abstudioseducation/');
    }
  });

  it('matches a LinkedIn handle to a name only exactly, or with a LinkedIn numeric suffix', () => {
    expect(profileHandleNames('/in/zoe-kurtz', 'Zoe Kurtz')).toBe(true);
    expect(profileHandleNames('/in/godwin-ngaju-824137b6', 'Godwin Ngaju')).toBe(true);
    expect(profileHandleNames('/in/zoe-kurtz-smith', 'Zoe Kurtz')).toBe(false);
    expect(profileHandleNames('/in/zoe', 'Zoe Kurtz')).toBe(false);
    expect(profileHandleNames('/company/zoe-kurtz', 'Zoe Kurtz')).toBe(false);
  });
});
