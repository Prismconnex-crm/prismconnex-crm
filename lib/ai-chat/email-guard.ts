import type { ProtectedEmail } from "@/models/contact-reveal";

/**
 * Keeps unrevealed contact emails out of the AI Copilot.
 *
 * Two layers. Tools hand the model only what the UI would show this workspace
 * (`describeEmailForModel`): a masked address stays masked. Then every reply is
 * filtered (`redactEmails`) so any full address the model produces — guessed
 * from a name and a masked domain, hallucinated, or otherwise — is removed
 * unless this workspace may see it: one a tool returned as revealed, or one the
 * user typed themselves.
 */

// Local part needs at least one real character before "@", so masked forms
// like "i******@4matrix.com" never match ("*" is not in the class).
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;

export const HIDDEN_EMAIL_TEXT = "[email hidden — reveal it in the People tab]";

export function describeEmailForModel(email: ProtectedEmail | null, allowed: Set<string>): string | null {
    if (!email) return null;
    if (email.state === "revealed") {
        allowed.add(email.email.trim().toLowerCase());
        return email.email;
    }
    return `${email.masked} (masked — not revealed for this workspace)`;
}

export function emailsIn(text: string): string[] {
    return (text.match(EMAIL_PATTERN) ?? []).map((e) => e.toLowerCase());
}

export function redactEmails(text: string, allowed: ReadonlySet<string>): { text: string; redacted: number } {
    let redacted = 0;
    const out = text.replace(EMAIL_PATTERN, (match) => {
        if (allowed.has(match.toLowerCase())) return match;
        redacted += 1;
        return HIDDEN_EMAIL_TEXT;
    });
    return { text: out, redacted };
}
