import type { EngineLead } from '@/models/automation';

export const engineLead = (over: Partial<EngineLead> = {}): EngineLead => ({
  id: 'l1', workspaceId: 'w1', fullName: 'Ana Ruiz', email: 'ana@acme.test', phone: null,
  jobTitle: 'Head of Procurement', companyName: 'Acme GmbH', country: 'Germany',
  ownerId: 'u1', ownerName: 'Sam Rep', status: 'NEW', source: 'EVENT', score: 62,
  nextFollowUpAt: null, updatedAt: '2026-11-26T12:00:00.000Z', ...over,
});
