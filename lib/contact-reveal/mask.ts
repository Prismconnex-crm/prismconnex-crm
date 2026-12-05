/**
 * Email masking, pure and isomorphic.
 *
 * The local part keeps its first character and is padded with a FIXED run of
 * asterisks, so the mask leaks neither the address's length nor anything past
 * the first letter: `indrani@4matrix.com` and `ian@4matrix.com` both read
 * `i******@4matrix.com`. The domain stays visible — it is the company, which
 * the page already names.
 */

const STARS = "******";

export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

export function maskEmail(email: string): string {
    const value = email.trim();
    const at = value.lastIndexOf("@");
    if (at <= 0) return STARS; // not an address: reveal nothing at all
    const domain = value.slice(at + 1);
    return `${value[0]}${STARS}@${domain}`;
}
