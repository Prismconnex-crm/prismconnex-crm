import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Both repositories and the tenant lookup are faked: the suite never dials a database.
const searchRepo = vi.hoisted(() => ({ searchCompanies: vi.fn(), contactsFor: vi.fn(), existingLeads: vi.fn() }));
const leadRepo = vi.hoisted(() => ({ create: vi.fn(), findDuplicate: vi.fn() }));
const mocks = vi.hoisted(() => ({ resolveTenant: vi.fn() }));

vi.mock('@/repositories/lead-company-search.repository', () => ({ LeadCompanySearchRepository: searchRepo }));
vi.mock('@/repositories/lead.repository', () => ({ LeadRepository: leadRepo }));
vi.mock('@/repositories/workspace-member.repository', () => ({ WorkspaceMemberRepository: { isMember: vi.fn().mockResolvedValue(true) } }));
vi.mock('@/lib/audit/audit.service', () => ({ AuditService: { log: vi.fn() } }));
vi.mock('@/services/webhook.service', () => ({ WebhookService: { publish: vi.fn() } }));
vi.mock('@/services/notification.service', () => ({ NotificationService: { create: vi.fn().mockResolvedValue(undefined) } }));
vi.mock('@/services/automation.service', () => ({ AutomationService: { emit: vi.fn().mockResolvedValue(false) } }));
vi.mock('@/lib/auth/tenant', () => ({ resolveTenant: mocks.resolveTenant }));
vi.mock('@/lib/db/prisma', () => ({ prisma: new Proxy({}, { get: () => { throw new Error('database touched'); } }) }));

import {
  COMPANY_SEARCH_TEXT,
  buildCompanySearchSql,
  companyLogoUrl,
  describeMatch,
  displayCompanyName,
  escapeLike,
  formatLocation,
  phoneDigits,
  websiteHref,
  type CompanySearchRow,
} from '@/lib/leads/company-search';
import { LeadCompanySearchService } from '@/services/lead-company-search.service';
import { LeadService } from '@/services/lead.service';
import { GET as companySearch } from '@/app/api/leads/company-search/route';
import { CreateLeadSchema, LEAD_SOURCES, LeadCompanySearchQuerySchema } from '@/models/lead';
import { sourceLabel } from '@/lib/leads/presentation';
import { ConflictError, ForbiddenError } from '@/lib/http/errors';
import type { TenantContext } from '@/lib/auth/tenant';

const tenant = (role = 'SALES_REP'): TenantContext => ({ userId: 'user-1', email: 'me@x.com', workspaceId: 'ws-1', role });

function row(overrides: Partial<CompanySearchRow> = {}): CompanySearchRow {
  return {
    id: 'co-1', name: 'Acme Robotics 123456', category: 'industrial automation', domain: 'acme.com', website: 'https://acme.com',
    headquarters: 'Bengaluru, India', region: 'Asia', email: 'info@acme.com', phone: '+91 80 1234 5678', tags: null, contactName: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('company search rules', () => {
  it('escapes LIKE wildcards and recognises phone numbers', () => {
    expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
    expect(phoneDigits('+91 (80) 1234-5678')).toBe('918012345678');
    expect(phoneDigits('acme')).toBeNull();
    expect(phoneDigits('12')).toBeNull();
  });

  it('binds every user value as a parameter and uses the indexed expression', () => {
    const { sql, params } = buildCompanySearchSql("O'Brien %", 8, 16);
    expect(sql).not.toContain("O'Brien");
    expect(sql).toContain(`${COMPANY_SEARCH_TEXT} ILIKE $1`);
    expect(sql).toContain('LIMIT 9 OFFSET 16');
    expect(params).toEqual(["%O'Brien \\%%", "o'brien %", "o'brien \\%%", "%O'Brien \\%%"]);
    // A phone number is matched on its digits.
    expect(buildCompanySearchSql('+91 80-1234', 8, 0).params[0]).toBe('%91801234%');
  });

  it('keeps the search expression identical to the migration index, or Postgres ignores the index', () => {
    const migration = readFileSync(join(process.cwd(), 'prisma/migrations/20261212180000_lead_company_search_index/migration.sql'), 'utf8');
    expect(migration).toContain(`USING gin (${COMPANY_SEARCH_TEXT} gin_trgm_ops)`);
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS');
    expect(migration).not.toMatch(/\b(DROP|ALTER|DELETE|UPDATE|TRUNCATE)\b/i);
  });

  it('shows names as the Companies page does and explains each match', () => {
    expect(displayCompanyName(row())).toBe('Acme Robotics');
    expect(displayCompanyName(row({ name: 'Studio 54', tags: 'exhibitor:ex-1' }))).toBe('Studio 54');
    expect(describeMatch(row(), 'acme')).toBe('Company name');
    expect(describeMatch(row({ contactName: 'Jane Doe' }), 'jane')).toBe('Contact: Jane Doe');
    expect(describeMatch(row(), 'info@')).toBe('Email');
    expect(describeMatch(row(), 'automation')).toBe('Industry');
    expect(describeMatch(row(), 'bengaluru')).toBe('Location');
    expect(describeMatch(row(), '8012345')).toBe('Phone');
    expect(formatLocation(row())).toBe('Bengaluru, India · Asia');
  });

  it('only builds logos and links for real domains and http(s) URLs', () => {
    expect(companyLogoUrl('acme.com')).toContain('url=https://acme.com');
    expect(companyLogoUrl('sharmatech123456.co.in')).toBeNull();
    expect(companyLogoUrl(null)).toBeNull();
    expect(websiteHref(null, 'acme.com')).toBe('https://acme.com/');
    expect(websiteHref('javascript:alert(1)', null)).toBeNull();
  });

  it('validates the query and adds the Companies lead source', () => {
    expect(LeadCompanySearchQuerySchema.safeParse({ q: 'a' }).success).toBe(false);
    expect(LeadCompanySearchQuerySchema.parse({ q: ' acme ' })).toEqual({ q: 'acme', limit: 8, offset: 0 });
    expect(LeadCompanySearchQuerySchema.safeParse({ q: 'acme', limit: '500' }).success).toBe(false);
    expect(LEAD_SOURCES).toContain('COMPANIES');
    expect(sourceLabel('COMPANIES')).toBe('Companies');
  });
});

describe('LeadCompanySearchService', () => {
  it('returns companies with their contacts and marks people and companies that are already leads', async () => {
    searchRepo.searchCompanies.mockResolvedValue([row(), row({ id: 'co-2', name: 'Beta Labs', domain: null, website: null, email: null, phone: null })]);
    searchRepo.contactsFor.mockResolvedValue([
      { id: 'c-1', companyId: 'co-1', fullName: 'Jane Doe', jobTitle: 'CTO', email: 'Jane@Acme.com', phone: null },
      { id: 'c-2', companyId: 'co-1', fullName: 'Raj Kumar', jobTitle: null, email: 'raj@acme.com', phone: null },
    ]);
    searchRepo.existingLeads.mockResolvedValue([{ id: 'lead-9', fullName: 'Jane Doe', email: 'jane@acme.com', companyKey: 'acme robotics' }]);

    const result = await new LeadCompanySearchService(tenant('VIEWER')).search({ q: 'acme', limit: 1, offset: 0 });

    expect(searchRepo.searchCompanies).toHaveBeenCalledWith('acme', 1, 0);
    expect(searchRepo.existingLeads).toHaveBeenCalledWith('ws-1', ['acme robotics'], ['jane@acme.com', 'raj@acme.com']);
    expect(result.hasMore).toBe(true);
    expect(result.items).toHaveLength(1);
    const [acme] = result.items;
    expect(acme).toMatchObject({ name: 'Acme Robotics', industry: 'Industrial Automation', email: 'info@acme.com', matchedOn: 'Company name' });
    expect(acme.existingLeads).toEqual([{ id: 'lead-9', name: 'Jane Doe' }]);
    expect(acme.contacts.map((c) => [c.fullName, c.existingLead?.id ?? null])).toEqual([['Jane Doe', 'lead-9'], ['Raj Kumar', null]]);
  });

  it('refuses a caller with no workspace role', async () => {
    await expect(new LeadCompanySearchService(tenant('NONE')).search({ q: 'acme', limit: 8, offset: 0 })).rejects.toBeInstanceOf(ForbiddenError);
    expect(searchRepo.searchCompanies).not.toHaveBeenCalled();
  });
});

describe('adding a lead from Companies', () => {
  const input = (overrides: Record<string, unknown> = {}) =>
    CreateLeadSchema.parse({ fullName: 'Raj Kumar', email: 'raj@acme.com', companyName: 'Acme Robotics', source: 'COMPANIES', ...overrides });

  it('refuses the same email with a message the form puts on the email field', async () => {
    leadRepo.findDuplicate.mockResolvedValue({ id: 'lead-9', fullName: 'Raj K', email: 'RAJ@acme.com', companyName: 'Acme Robotics' });
    const error = await new LeadService(tenant()).create(input()).catch((caught) => caught);
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.message).toBe('email: raj@acme.com already belongs to the lead Raj K.');
    expect(leadRepo.create).not.toHaveBeenCalled();
  });

  it('refuses the same person at the same company on the name field', async () => {
    leadRepo.findDuplicate.mockResolvedValue({ id: 'lead-9', fullName: 'Raj Kumar', email: null, companyName: 'Acme Robotics' });
    const error = await new LeadService(tenant()).create(input({ email: '' })).catch((caught) => caught);
    expect(error.message).toBe('fullName: Raj Kumar at Acme Robotics is already a lead.');
  });

  it('creates a different contact at the same company as a NEW lead with source Companies', async () => {
    leadRepo.findDuplicate.mockResolvedValue(null);
    leadRepo.create.mockImplementation(async (_ws: string, data: Record<string, unknown>) => ({
      id: 'lead-10', workspaceId: 'ws-1', companyId: null, phone: null, jobTitle: null, nextFollowUpAt: null, deal: null, owner: null, ownerId: 'user-1', score: 0,
      createdAt: new Date(), updatedAt: new Date(), ...data,
    }));
    const lead = await new LeadService(tenant()).create(input());
    expect(leadRepo.findDuplicate).toHaveBeenCalledWith('ws-1', expect.objectContaining({ fullName: 'Raj Kumar', email: 'raj@acme.com', companyName: 'Acme Robotics' }));
    expect(lead).toMatchObject({ status: 'NEW', source: 'COMPANIES', companyName: 'Acme Robotics' });
  });

  it('leaves other lead sources unchanged', async () => {
    leadRepo.create.mockImplementation(async (_ws: string, data: Record<string, unknown>) => ({
      id: 'lead-11', workspaceId: 'ws-1', companyId: null, phone: null, jobTitle: null, nextFollowUpAt: null, deal: null, owner: null, ownerId: 'user-1', score: 0,
      createdAt: new Date(), updatedAt: new Date(), ...data,
    }));
    await new LeadService(tenant()).create(input({ source: 'MANUAL' }));
    expect(leadRepo.findDuplicate).not.toHaveBeenCalled();
  });
});

describe('GET /api/leads/company-search', () => {
  const call = (query: string) => companySearch(new Request(`http://localhost/api/leads/company-search${query}`) as never);

  it('answers 401 without a workspace session, before any database read', async () => {
    mocks.resolveTenant.mockResolvedValue(null);
    expect((await call('?q=acme')).status).toBe(401);
    expect(searchRepo.searchCompanies).not.toHaveBeenCalled();
  });

  it('answers 400 for a one-character query and 200 with results otherwise', async () => {
    mocks.resolveTenant.mockResolvedValue(tenant('VIEWER'));
    expect((await call('?q=a')).status).toBe(400);
    searchRepo.searchCompanies.mockResolvedValue([]);
    searchRepo.contactsFor.mockResolvedValue([]);
    searchRepo.existingLeads.mockResolvedValue([]);
    const res = await call('?q=acme&limit=5');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], hasMore: false });
    expect(searchRepo.searchCompanies).toHaveBeenCalledWith('acme', 5, 0);
  });
});
