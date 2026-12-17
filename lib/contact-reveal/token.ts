import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync } from "node:crypto";

import { normalizeEmail } from "./mask";

/**
 * Opaque reveal tokens. SERVER ONLY (node:crypto, reads AUTH_SECRET).
 *
 * A token is the email sealed with AES-256-GCM under a key derived from
 * AUTH_SECRET, with the viewer's workspace id as associated data. So:
 *  - the browser cannot read the address out of it (that is the paywall);
 *  - it cannot be guessed-and-confirmed, unlike a bare hash of the address,
 *    which anyone could check `firstname@domain` candidates against;
 *  - a token copied into another workspace fails to open.
 *
 * The IV is an HMAC of (workspace, address) — a synthetic IV. Encryption is
 * therefore deterministic per workspace: the same address yields the same
 * token wherever it appears, so revealing it in one table updates every other
 * copy on the page. GCM's nonce-reuse hazard needs two DIFFERENT plaintexts
 * under one IV, which a plaintext-derived IV rules out.
 */

const PREFIX = "r1.";
const DEV_SECRET = "prismconnex-dev-secret";

let keys: { enc: Buffer; iv: Buffer } | null = null;

function derivedKeys() {
    if (keys) return keys;
    let secret = process.env.AUTH_SECRET;
    if (!secret) {
        if ((process.env.NODE_ENV as string) === "production") {
            throw new Error("AUTH_SECRET must be set in production to seal contact reveal tokens.");
        }
        secret = DEV_SECRET;
    }
    const derive = (info: string) => Buffer.from(hkdfSync("sha256", secret!, "pcx-contact-reveal", info, 32));
    keys = { enc: derive("enc-v1"), iv: derive("iv-v1") };
    return keys;
}

/** For tests that change AUTH_SECRET. */
export function resetRevealKeysForTests() {
    keys = null;
}

/** What UnlockedContact.emailHash stores. Never sent to the client. */
export function emailHash(email: string): string {
    return createHash("sha256").update(normalizeEmail(email)).digest("hex");
}

export function sealEmail(email: string, workspaceId: string): string {
    const { enc, iv: ivKey } = derivedKeys();
    const plain = Buffer.from(normalizeEmail(email), "utf8");
    const aad = Buffer.from(workspaceId, "utf8");
    const iv = createHmac("sha256", ivKey).update(aad).update("\0").update(plain).digest().subarray(0, 12);
    const cipher = createCipheriv("aes-256-gcm", enc, iv);
    cipher.setAAD(aad);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return PREFIX + Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url");
}

/** The sealed address, or null for anything forged, truncated or from another workspace. */
export function openEmail(token: string, workspaceId: string): string | null {
    if (typeof token !== "string" || !token.startsWith(PREFIX) || token.length > 1024) return null;
    try {
        const raw = Buffer.from(token.slice(PREFIX.length), "base64url");
        if (raw.length < 12 + 16 + 3) return null;
        const decipher = createDecipheriv("aes-256-gcm", derivedKeys().enc, raw.subarray(0, 12));
        decipher.setAAD(Buffer.from(workspaceId, "utf8"));
        decipher.setAuthTag(raw.subarray(raw.length - 16));
        const plain = Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]);
        return plain.toString("utf8");
    } catch {
        return null;
    }
}
