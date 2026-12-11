import { z } from 'zod';
import { LEAD_SOURCES, LEAD_STATUSES } from '@/models/lead';

export const AUTOMATION_TRIGGERS = ['lead.created', 'lead.assigned', 'lead.follow_up_due'] as const;
export const AutomationInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  status: z.enum(['draft', 'active', 'paused']),
  conditions: z.object({ status: z.enum(LEAD_STATUSES).optional(), source: z.enum(LEAD_SOURCES).optional() }).strict(),
}).strict();
export type AutomationInput = z.infer<typeof AutomationInputSchema>;
export const AutomationUpdateSchema = AutomationInputSchema.extend({ expectedRevision: z.number().int().positive() });
export type AutomationTrigger = AutomationInput['trigger'];
export type AutomationRule = Omit<AutomationInput, 'status'> & {
  id: string; workspaceId: string; status: AutomationInput['status'] | 'deleted';
  createdAt: string; updatedAt: string; revision: number;
};
export type AutomationLead = {
  id: string; workspaceId: string; fullName: string | null; ownerId: string | null;
  status: string; source: string; nextFollowUpAt: string | null; updatedAt: string;
};
export type AutomationRun = {
  id: string; workspaceId: string; ruleId: string; ruleName: string; ruleRevision: number;
  eventKey: string; leadId: string; lead: AutomationLead; status: string;
  attempts: number; result: string | null; createdAt: string; updatedAt: string;
};
export type AutomationOverview = {
  rules: AutomationRule[]; runs: AutomationRun[]; canManage: boolean;
  stats: { active: number; succeeded: number; failed: number; pending: number };
};
export const AUTOMATION_TEMPLATES: { trigger: AutomationTrigger; name: string; description: string }[] = [
  { trigger: 'lead.created', name: 'New lead alert', description: 'Notify the assigned owner when a lead is added.' },
  { trigger: 'lead.assigned', name: 'Lead assignment alert', description: 'Notify the new owner when a lead is reassigned.' },
  { trigger: 'lead.follow_up_due', name: 'Follow-up reminder', description: 'Notify the owner when a lead follow-up becomes due. Closed leads are excluded.' },
];
