import type { EngineLead, TriggerType } from '@/models/automation';
import { AutomationService } from '@/services/automation.service';

/**
 * Sequence outcomes as Automation triggers. One occurrence per recipient
 * enrollment, so a scheduler retry can never queue the same rule twice; the
 * engine's loop guard and re-entry policy still apply on top.
 */
export async function emitSequenceEvent(input: {
  workspaceId: string;
  trigger: Extract<TriggerType, 'sequence.replied' | 'sequence.completed' | 'sequence.meeting_booked'>;
  lead: EngineLead;
  sequenceId: string;
  recipientId: string;
  enrollment: number;
}) {
  const { extra: _extra, ...lead } = input.lead;
  void _extra;
  return AutomationService.emit({
    workspaceId: input.workspaceId,
    trigger: input.trigger,
    lead,
    occurredAt: new Date().toISOString(),
    occurrenceKey: `${input.sequenceId}:${input.recipientId}:${input.enrollment}`,
    sequenceId: input.sequenceId,
  });
}
