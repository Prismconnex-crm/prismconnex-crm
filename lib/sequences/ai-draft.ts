import { z } from 'zod';
import { buildChain } from '@/lib/sequences/templates';
import { unknownVariables } from '@/lib/sequences/graph';
import type { SequenceGraph } from '@/models/sequence-graph';

/**
 * AI-assisted sequence drafting. Only ever produces a *draft*: the owner reviews
 * every step in the builder before anything can be activated. Runs only when
 * ANTHROPIC_API_KEY is configured.
 */

export const AiDraftRequestSchema = z.object({
  goal: z.string().trim().min(5).max(600),
  audience: z.string().trim().max(300).default(''),
  tone: z.enum(['friendly', 'professional', 'direct']).default('professional'),
  emails: z.number().int().min(1).max(5).default(3),
  eventName: z.string().trim().max(200).default(''),
  includeCallTask: z.boolean().default(true),
});
export type AiDraftRequest = z.infer<typeof AiDraftRequestSchema>;

const AiDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  emails: z.array(z.object({
    waitDays: z.number().int().min(0).max(30),
    subject: z.string().trim().min(1).max(200).regex(/^[^\r\n]*$/),
    body: z.string().trim().min(1).max(4000),
  })).min(1).max(5),
});
export type AiDraft = z.infer<typeof AiDraftSchema>;

/** JSON schema the model must answer in (structured outputs). */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'emails'],
  properties: {
    name: { type: 'string', description: 'Short sequence name, under 60 characters' },
    emails: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['waitDays', 'subject', 'body'],
        properties: {
          waitDays: { type: 'integer', description: 'Days to wait before this email; 0 for the first' },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
      },
    },
  },
} as const;

const VARIABLES = '{{FirstName}}, {{LastName}}, {{CompanyName}}, {{JobTitle}}, {{Industry}}, {{EventName}}, {{EventDate}}, {{SenderName}}, {{MeetingLink}}';

export function buildPrompt(input: AiDraftRequest) {
  return [
    `Write a B2B sales email sequence of exactly ${input.emails} email(s).`,
    `Goal: ${input.goal}`,
    input.audience && `Audience: ${input.audience}`,
    input.eventName && `It relates to the event "${input.eventName}"; use {{EventName}} rather than the literal name.`,
    `Tone: ${input.tone}. Each email under 120 words, one clear ask, no invented facts, statistics, customer names or prices.`,
    `Personalize only with these placeholders, exactly as written: ${VARIABLES}. Sign off with {{SenderName}}.`,
    'Formatting: plain text; **bold** sparingly; "- " for bullets; no HTML. Do not add an unsubscribe line (it is added automatically).',
    'Subjects are one line. Later emails follow up on earlier ones; waitDays is 2 to 7 after the first.',
  ].filter(Boolean).join('\n');
}

/** Validates the model's JSON and rejects placeholders no recipient could fill. */
export function parseDraft(raw: string): AiDraft {
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error('The AI response was not valid JSON'); }
  const draft = AiDraftSchema.parse(value);
  for (const email of draft.emails) {
    const unknown = unknownVariables(`${email.subject} ${email.body}`);
    if (unknown.length) throw new Error(`The AI used unknown placeholders: ${unknown.join(', ')}`);
  }
  return draft;
}

/** Email → wait → stop if replied → …; an optional call task after the first email. */
export function draftToGraph(draft: AiDraft, includeCallTask: boolean): SequenceGraph {
  const steps: Parameters<typeof buildChain>[0] = [];
  draft.emails.forEach((email, index) => {
    if (index > 0) {
      steps.push({ kind: 'wait', days: Math.max(1, email.waitDays) });
      steps.push({ kind: 'stop_if_replied' });
    }
    steps.push({ kind: 'email', subject: email.subject, body: email.body });
    if (index === 0 && includeCallTask && draft.emails.length > 1) {
      steps.push({ kind: 'task', type: 'call_task', title: 'Call {{FullName}} at {{CompanyName}}', dueInDays: 2 });
    }
  });
  return buildChain(steps);
}

export const AI_MODEL = () => process.env.SEQUENCES_AI_MODEL?.trim() || 'claude-opus-5-5';

/** Calls Claude with structured outputs; throws a safe message on any failure. */
export async function generateDraft(input: AiDraftRequest): Promise<AiDraft> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('AI drafting is not configured on this server.');
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
  let response;
  try {
    response = await client.beta.messages.create({
      model: AI_MODEL(),
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: OUTPUT_SCHEMA } },
      system: 'You write concise, honest B2B outreach emails for a CRM user. The user reviews and edits every email before anything is sent.',
      messages: [{ role: 'user', content: buildPrompt(input) }],
    });
  } catch (error) {
    if (error instanceof Anthropic.RateLimitError) throw new Error('The AI service is busy. Try again in a minute.');
    if (error instanceof Anthropic.AuthenticationError) throw new Error('The AI service rejected the server credentials.');
    if (error instanceof Anthropic.APIError) throw new Error(`The AI service returned an error (${error.status ?? 'network'}).`);
    throw new Error('Could not reach the AI service.');
  }
  if (response.stop_reason === 'refusal') throw new Error('The AI declined this request. Rephrase the goal and try again.');
  if (response.stop_reason === 'max_tokens') throw new Error('The AI response was cut off. Ask for fewer emails.');
  const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  return parseDraft(text);
}
