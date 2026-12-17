import { createHmac, hkdfSync } from "node:crypto";

import { normalizeEmail } from "@/lib/contact-reveal/mask";

/**
 * Stable, opaque keys for People-table contacts, used as list-membership ids.
 * SERVER ONLY (node:crypto, reads AUTH_SECRET).
 *
 * The contacts come from sources that share no row id (imported lists,
 * Prospeo, the show directory), so a key is derived from who the person is:
 * their email, else their LinkedIn profile, else their name at the company.
 * It is an HMAC under a server secret, not a bare hash: a sha256 of an email
 * could be checked against guessed `firstname@domain` candidates, which would
 * leak masked addresses through the list feature.
 */

const PREFIX = "k1.";
const DEV_SECRET = "prismconnex-dev-secret";

let key: Buffer | null = null;

function hmacKey(): Buffer {
    if (key) return key;
    let secret = process.env.AUTH_SECRET;
    if (!secret) {
        if ((process.env.NODE_ENV as string) === "production") {
            throw new Error("AUTH_SECRET must be set in production to derive contact keys.");
        }
        secret = DEV_SECRET;
    }
    key = Buffer.from(hkdfSync("sha256", secret, "pcx-contact-lists", "contact-key-v1", 32));
    return key;
}

/** For tests that change AUTH_SECRET. */
export function resetContactKeyForTests() {
    key = null;
}

function linkedInIdentity(url: string): string | null {
    const match = url.trim().toLowerCase().match(/linkedin\.com\/(in|pub)\/([^/?#]+)/);
    return match ? `${match[1]}/${decodeURIComponent(match[2])}` : null;
}

export type ContactIdentity = {
    email?: string | null;
    personLinkedInUrl?: string | null;
    fullName: string;
    company?: string | null;
};

/** The contact's list key, or null when there is nothing to identify them by. */
export function contactListKey(contact: ContactIdentity, fallbackCompany?: string | null): string | null {
    let identity: string | null = null;
    if (contact.email?.trim()) identity = `e:${normalizeEmail(contact.email)}`;
    if (!identity && contact.personLinkedInUrl) {
        const profile = linkedInIdentity(contact.personLinkedInUrl);
        if (profile) identity = `l:${profile}`;
    }
    if (!identity) {
        const name = contact.fullName.trim().toLowerCase().replace(/\s+/g, " ");
        const company = (contact.company ?? fallbackCompany ?? "").trim().toLowerCase().replace(/\s+/g, " ");
        if (name && company) identity = `n:${company}\u0001${name}`;
    }
    if (!identity) return null;
    return PREFIX + createHmac("sha256", hmacKey()).update(identity).digest("base64url");
}

/** Shape check for keys arriving from the browser. */
export function isContactListKey(value: unknown): value is string {
    return typeof value === "string" && /^k1\.[A-Za-z0-9_-]{43}$/.test(value);
}
