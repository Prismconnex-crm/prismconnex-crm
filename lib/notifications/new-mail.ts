export type MailProvider = "gmail" | "outlook" | "microsoft365";
export type MailPreview = { id: string; sender: string; subject: string; receivedAt: string | null };
export type MailboxSnapshot = { key: string; provider: MailProvider; checkedAt: string; messages: MailPreview[] };
export type MailSnapshotResponse = { enabled: boolean; mailboxes: MailboxSnapshot[] };
export type MailCursor = { since: number; seen: string[] };
export type MailPopup = MailPreview & { key: string; provider: MailProvider };

export function senderDisplayName(from: string) {
    const name = from.replace(/<[^>]*>/g, "").trim().replace(/^"|"$/g, "");
    return name || from.match(/<([^>]+)>/)?.[1] || "Unknown sender";
}

/** The first successful snapshot is a baseline, never a burst of old mail. */
export function detectNewMail(previous: MailCursor | undefined, mailbox: MailboxSnapshot): { cursor: MailCursor; latest: MailPreview | null; arrivals: MailPreview[] } {
    const valid = mailbox.messages.filter((mail) => mail.receivedAt && Number.isFinite(Date.parse(mail.receivedAt)));
    if (!previous) return {
        cursor: { since: Date.parse(mailbox.checkedAt), seen: mailbox.messages.map((mail) => mail.id) }, latest: null, arrivals: [],
    };
    // Freshness is "not seen before", not "newer than the high-water mark": a provider can
    // index a message after a newer one was already seen. The grace window still keeps old
    // mail that is moved back into the inbox from being announced.
    const fresh = valid.filter((mail) => Date.parse(mail.receivedAt!) >= previous.since - LATE_ARRIVAL_GRACE_MS && !previous.seen.includes(mail.id))
        .sort((a, b) => Date.parse(b.receivedAt!) - Date.parse(a.receivedAt!));
    const since = Math.max(previous.since, ...valid.map((mail) => Date.parse(mail.receivedAt!)));
    return {
        cursor: { since, seen: Array.from(new Set([...mailbox.messages.map((mail) => mail.id), ...previous.seen])).slice(0, MAX_SEEN_IDS) },
        latest: fresh[0] ?? null,
        arrivals: fresh,
    };
}

const LATE_ARRIVAL_GRACE_MS = 10 * 60_000;
const MAX_SEEN_IDS = 200;
