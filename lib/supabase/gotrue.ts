import { createHash, randomBytes } from "node:crypto";
import {
    ApiError,
    BadRequestError,
    ConflictError,
    EmailDeliveryError,
    EmailNotConfirmedError,
    InternalServerError,
    InvalidOtpError,
    TooManyRequestsError,
    UnauthorizedError,
} from "@/lib/http/errors";
import { authDebug, authDebugError, maskEmail, maskToken } from "@/lib/auth/auth-debug";

/**
 * Thin wrapper over the Supabase Auth (GoTrue) REST API.
 *
 * Deliberately dependency-free — `@supabase/supabase-js` would work
 * identically, but every endpoint we need is a plain JSON POST and the project
 * avoids new installs. This module is the single place that knows the wire
 * format, mirroring the role lib/auth/cognito.ts played for Cognito.
 *
 * The anon key is sufficient for all of these: signup, the password grant, and
 * the OAuth authorize/PKCE endpoints are all public. Nothing here needs the
 * service_role key.
 */

export type SupabaseUser = {
    id: string;
    email?: string | null;
    phone?: string | null;
    created_at?: string;
    last_sign_in_at?: string | null;
    email_confirmed_at?: string | null;
    /** Empty on the obfuscated user returned for an already-registered signup. */
    identities?: unknown[] | null;
    user_metadata?: Record<string, unknown> | null;
    /** Present on GET /user. Only `verified` factors actually gate sign-in. */
    factors?: SupabaseFactor[] | null;
};

export type SupabaseFactor = {
    id: string;
    friendly_name?: string | null;
    factor_type: string;
    status: "verified" | "unverified";
    created_at?: string;
    updated_at?: string;
};

export type SupabaseSession = {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    token_type: string;
    user: SupabaseUser;
};

export type SignUpMetadata = {
    first_name: string;
    middle_name?: string;
    last_name: string;
    phone?: string;
};

function config() {
    const url = process.env.SUPABASE_URL;
    const anonKey = process.env.SUPABASE_ANON_KEY;

    // Guard with a readable message. The previous Cognito implementation passed
    // an empty clientId straight through to AWS, which surfaced as a raw
    // "2 validation errors detected: Value '' at 'clientId' failed to satisfy
    // constraint" response to the end user.
    if (!url || !anonKey) {
        throw new InternalServerError(
            "Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env."
        );
    }

    return { url: url.replace(/\/$/, ""), anonKey };
}

export function isSupabaseAuthConfigured() {
    return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY);
}

/** GoTrue error bodies vary by version; pull a usable message out of any shape. */
function extractMessage(body: unknown, fallback: string) {
    if (body && typeof body === "object") {
        const b = body as Record<string, unknown>;
        for (const key of ["error_description", "msg", "message", "error"]) {
            const value = b[key];
            if (typeof value === "string" && value.trim()) return value;
        }
    }
    return fallback;
}

/** GoTrue's machine-readable `error_code` (e.g. "otp_expired"), when present. */
function extractErrorCode(body: unknown): string | undefined {
    if (body && typeof body === "object") {
        const value = (body as Record<string, unknown>).error_code;
        if (typeof value === "string") return value;
    }
    return undefined;
}

async function request<T>(
    path: string,
    init: {
        method: "GET" | "POST" | "PUT" | "DELETE";
        body?: unknown;
        accessToken?: string;
    }
): Promise<T> {
    const { url, anonKey } = config();

    let res: Response;
    try {
        res = await fetch(`${url}/auth/v1${path}`, {
            method: init.method,
            headers: {
                apikey: anonKey,
                Authorization: `Bearer ${init.accessToken ?? anonKey}`,
                "Content-Type": "application/json",
            },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
            cache: "no-store",
        });
    } catch (error) {
        console.error("[Supabase Auth] request could not reach the service", {
            endpoint: path,
            reason: error instanceof Error ? error.message : "Unknown network error",
        });
        throw new ApiError(
            "Authentication is temporarily unavailable. Please try again shortly.",
            503
        );
    }

    const text = await res.text();
    const json = text ? (JSON.parse(text) as unknown) : null;

    if (!res.ok) {
        const message = extractMessage(json, "Authentication request failed");

        // Log exactly what Supabase said, to the server console only.
        //
        // The mappings below deliberately re-word the response (a 401 becomes
        // "Invalid email or password"), which is right for the UI but erases
        // what is needed to tell a bad password from an expired recovery token.
        // This is logged rather than attached to the thrown error because
        // jsonError() serialises ApiError.details straight to the client, so
        // anything put there would leak the upstream body to the browser on
        // every failed sign-in.
        authDebug("supabase responded with an error", {
            endpoint: path,
            status: res.status,
            body: json ?? text ?? null,
        });

        // 400 from GoTrue covers both "bad credentials" and "bad input"; map the
        // credential cases to 401 so the UI can distinguish them.
        if (res.status === 401 || /invalid login credentials/i.test(message)) {
            throw new UnauthorizedError("Invalid email or password");
        }
        const errorCode = extractErrorCode(json);

        if (errorCode === "email_not_confirmed" || /email not confirmed/i.test(message)) {
            throw new EmailNotConfirmedError();
        }

        // GoTrue answers a wrong, expired AND already-used OTP identically
        // (403 otp_expired, "Token has expired or is invalid"), so one message
        // has to cover all three.
        if (errorCode === "otp_expired" || /token has expired or is invalid/i.test(message)) {
            throw new InvalidOtpError();
        }

        // GoTrue answers 500 `unexpected_failure` "Error sending confirmation
        // email" / "Error sending recovery email" when its SMTP send fails —
        // bad SMTP credentials, an unverified sender, or the wrong host/port in
        // the dashboard's SMTP settings (the signup is rolled back, so no
        // half-created user is left behind). Nothing the user typed is wrong,
        // so say so instead of passing the mailer's wording through; the exact
        // body is in the authDebug line above. See docs/SUPABASE_EMAIL_OTP.md.
        if (/error sending .*email/i.test(message)) {
            // Logged unconditionally (authDebug is off in production). GoTrue
            // never returns the SMTP server's own reason; `error_id` is what
            // finds it in Dashboard → Logs → Auth. None of these are secrets.
            const b = (json ?? {}) as Record<string, unknown>;
            console.error(
                "[Supabase Auth] the project's mailer failed to send. Check Authentication → SMTP Settings in the Supabase dashboard; search Logs → Auth for error_id.",
                {
                    endpoint: path,
                    status: res.status,
                    error_code: b.error_code ?? null,
                    error_id: b.error_id ?? res.headers.get("sb-request-id"),
                    msg: message,
                }
            );
            throw new EmailDeliveryError();
        }

        // GoTrue's per-user cooldown between emails to the same address.
        const cooldown = /after (\d+) seconds?/i.exec(message);
        if (res.status === 429 && cooldown) {
            const seconds = Number(cooldown[1]);
            throw new TooManyRequestsError(
                `Please wait ${seconds} seconds before requesting another code.`,
                seconds
            );
        }

        // Supabase's built-in email service is capped at a few messages per
        // hour for the whole project, and every signup with email confirmation
        // enabled spends one. Preserve the 429 instead of flattening it into a
        // generic 400, and say what to do about it — the raw GoTrue text
        // ("email rate limit exceeded") reads like an application bug.
        // (The per-address cooldown, which shares this 429, is handled above.)
        if (res.status === 429) {
            throw new ApiError(
                "Too many emails have been sent from this Supabase project. " +
                    "The built-in email service allows only a few per hour — wait and retry, " +
                    "or configure a custom SMTP provider in the Supabase dashboard.",
                429
            );
        }

        if (res.status >= 500) {
            throw new InternalServerError(message);
        }
        throw new BadRequestError(message);
    }

    return json as T;
}

/**
 * Creates the user in Supabase Auth. The password is hashed and stored by
 * Supabase in auth.users.encrypted_password — never in our database.
 *
 * `data` becomes auth.users.raw_user_meta_data, which the on_auth_user_created
 * trigger reads to populate public.profiles.
 *
 * Returns a session only when email confirmation is disabled for the project;
 * with confirmation enabled the caller must send the user to /auth/verify.
 */
export async function signUp(email: string, password: string, data: SignUpMetadata) {
    authDebug("POST /signup -> supabase", { email: maskEmail(email) });

    let result:
        // GoTrue returns the user object directly when there is no session,
        // and an AccessTokenResponse (user nested) when there is one.
        | (SupabaseUser & { access_token?: string; confirmation_sent_at?: string })
        | SupabaseSession;

    try {
        result = await request<typeof result>("/signup", {
            method: "POST",
            body: { email, password, data },
        });
    } catch (error) {
        // The error branch of the signup result, named as such. request()
        // already logs the raw GoTrue body; this line is what makes "signup
        // returned an error" distinguishable from "signup never ran" when
        // reading the console top to bottom.
        authDebugError("POST /signup", error);
        throw error;
    }

    // The whole signup result in one line — data / user / session / error —
    // because the usual question ("did Supabase take it?") is answered by the
    // combination, not by any one field.
    //
    // Nothing here is a credential. GoTrue never echoes the password, and the
    // access and refresh tokens are reported as present/absent rather than
    // printed; maskToken() is used anywhere a token itself must be recognisable.
    const asSession = result as Partial<SupabaseSession>;
    const asUser = result as Partial<SupabaseUser & { confirmation_sent_at?: string }>;

    authDebug("signup result", {
        data: result ? Object.keys(result).sort() : null,
        user: asSession.user?.id ?? asUser.id ?? null,
        session: asSession.access_token ? "<present>" : null,
        error: null,
    });

    if (result && "access_token" in result && result.access_token) {
        const session = result as SupabaseSession;

        // No confirmation email was sent, and none was needed: the project has
        // "Confirm email" switched off (mailer_autoconfirm), so GoTrue signed
        // the user straight in.
        authDebug("supabase returned a session — email confirmation is DISABLED", {
            userId: session.user?.id,
            note: "no verification email is sent in this mode",
        });

        return { user: session.user, session };
    }

    const user = result as SupabaseUser & { confirmation_sent_at?: string };

    // An address that already has a confirmed account comes back as 200 with
    // a fabricated id and an empty `identities` array (GoTrue's enumeration
    // protection) and no email is sent. Without this check the user is sent to
    // /auth/verify to wait for a code that never comes. An existing but
    // *unconfirmed* address keeps its identity and gets a fresh code instead.
    if (isExistingAccountSignUp(user)) {
        authDebug("signup address already has a confirmed account", {
            email: maskEmail(email),
        });
        throw new ConflictError(
            "An account with this email already exists. Please sign in, or reset your password if you've forgotten it."
        );
    }

    // The single most useful line when "no email arrived" is being diagnosed.
    //
    // `confirmation_sent_at` means GoTrue *handed the message to its mailer*
    // and nothing more — it is set even when the built-in SMTP then refuses to
    // deliver because the address is not a project team member. So a populated
    // value here plus an empty inbox localises the fault to SMTP/delivery
    // rather than to this call, which is otherwise indistinguishable from the
    // outside. See docs/SUPABASE_EMAIL_OTP.md.
    authDebug("supabase accepted the signup; confirmation email queued", {
        userId: user.id,
        emailConfirmedAt: user.email_confirmed_at ?? null,
        confirmationSentAt: user.confirmation_sent_at ?? null,
        note: "confirmation_sent_at only means 'queued to the mailer', not 'delivered'",
    });

    return { user, session: null };
}

/**
 * Re-sends the signup confirmation email, issuing a FRESH OTP.
 *
 * `type: "signup"` is what keeps this on the signup template and leaves the
 * recovery flow untouched — GoTrue's /resend also serves `email_change` and
 * `sms`, and passing the wrong one here would send the user a recovery mail.
 *
 * Note that GoTrue updates auth.users.confirmation_sent_at as part of this,
 * which is exactly what restarts the 90-second window enforced in
 * AuthService.verify — the new deadline is derived from Supabase's own
 * timestamp rather than from anything this app stores.
 *
 * Supabase answers 200 whether or not the address belongs to an unconfirmed
 * user (no enumeration), so a 200 means "queued", not "delivered".
 */
export async function resendSignUpOtp(email: string) {
    authDebug("POST /resend (type=signup) -> supabase", { email: maskEmail(email) });

    await request<unknown>("/resend", {
        method: "POST",
        body: { type: "signup", email },
    });

    authDebug("supabase queued a new confirmation email", {
        note: "a fresh OTP was generated; the previous one is now invalid",
    });
}

/** Verifies a password against Supabase Auth. */
export async function signInWithPassword(email: string, password: string) {
    return request<SupabaseSession>("/token?grant_type=password", {
        method: "POST",
        body: { email, password },
    });
}

/** Confirms a signup with the emailed 6-digit OTP. */
export async function verifySignUpOtp(email: string, token: string) {
    return request<SupabaseSession>("/verify", {
        method: "POST",
        body: { type: "signup", email, token },
    });
}

/**
 * A signup for an already-registered email gets an obfuscated user back
 * (enumeration protection): a random id and an empty `identities` array, and
 * no email is sent. An unconfirmed re-signup returns the real user with its
 * identity, and Supabase re-sends the code — that case must keep working.
 */
export function isExistingAccountSignUp(user: SupabaseUser) {
    return Array.isArray(user.identities) && user.identities.length === 0;
}

/** Sends the password-recovery email. */
export async function sendRecoveryEmail(email: string, redirectTo?: string) {
    const query = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : "";

    // redirectTo is logged in full and unmasked on purpose: a wrong or
    // non-allow-listed value is the failure that cannot be seen any other way,
    // because Supabase answers 200 either way and silently substitutes its own
    // Site URL when the value is not on the dashboard allow-list.
    authDebug("POST /recover -> supabase", { email: maskEmail(email), redirectTo });

    await request<unknown>(`/recover${query}`, { method: "POST", body: { email } });

    authDebug("supabase accepted the recovery request (HTTP 200)", {
        note: "200 means queued for delivery, not that SMTP succeeded",
    });
}

/** Exchanges a recovery OTP for a session so the password can be changed. */
export async function verifyRecoveryOtp(email: string, token: string) {
    return request<SupabaseSession>("/verify", {
        method: "POST",
        body: { type: "recovery", email, token },
    });
}

/**
 * Exchanges the `token_hash` from a recovery email link for a session — the
 * wire equivalent of `supabase.auth.verifyOtp({ type: 'recovery', token_hash })`.
 *
 * Unlike verifyRecoveryOtp above this takes no email: the hash already
 * identifies the user, which is what lets the reset page work from the link
 * alone without asking the user to re-type the address they just requested it
 * for (and without letting a caller aim a token at a different account).
 *
 * Only reachable when the project's recovery template emits `{{ .TokenHash }}`.
 * With the stock `{{ .ConfirmationURL }}` template GoTrue verifies the token
 * itself and hands us an access token instead — see lib/auth/recovery-link.ts.
 */
export async function verifyRecoveryTokenHash(tokenHash: string) {
    authDebug("POST /verify (type=recovery) -> supabase", { tokenHash: maskToken(tokenHash) });

    const session = await request<SupabaseSession>("/verify", {
        method: "POST",
        body: { type: "recovery", token_hash: tokenHash },
    });

    authDebug("recovery token exchanged for a session", { userId: session.user?.id });
    return session;
}

/** Sets a new password using a session obtained from a recovery token. */
export async function updatePassword(accessToken: string, password: string) {
    authDebug("PUT /user (set new password) -> supabase", {
        accessToken: maskToken(accessToken),
    });

    const user = await request<SupabaseUser>("/user", {
        method: "PUT",
        body: { password },
        accessToken,
    });

    authDebug("supabase updated the password", { userId: user.id, email: user.email });
    return user;
}

export async function getUser(accessToken: string) {
    return request<SupabaseUser>("/user", { method: "GET", accessToken });
}

/**
 * Starts an email change.
 *
 * Supabase does NOT apply this immediately: it emails a confirmation link to
 * the new address (and, if "Secure email change" is on, to the old one too),
 * and auth.users.email only moves once confirmed. The
 * `on_auth_user_email_updated` trigger from 001_create_profiles.sql then syncs
 * public.profiles.email.
 *
 * So the correct handling of the response is "we have asked", never "it is
 * done" — writing profiles.email ourselves would desync it from auth.users and
 * break sign-in, which resolves the typed identifier through that column.
 */
export async function updateUserEmail(accessToken: string, email: string) {
    return request<SupabaseUser>("/user", {
        method: "PUT",
        body: { email },
        accessToken,
    });
}

// ─── MFA / TOTP (AAL2) ───────────────────────────────────────────────
//
// The wire equivalents of supabase.auth.mfa.*. Four calls make up the whole
// feature, and the order matters:
//
//   enroll   -> returns a secret + QR. The factor is `unverified` and does
//               NOT yet gate anything.
//   challenge-> starts a short-lived attempt against a factor.
//   verify   -> proves the code. On the FIRST verify the factor flips to
//               `verified`; on every later one it upgrades the session to
//               aal2. Either way it returns a fresh session.
//   unenroll -> removes the factor.
//
// The security-critical detail is that an enrolled-but-unverified factor is
// inert. If enrolment alone were treated as "2FA on", a user who scanned the
// QR but never typed a code would be locked out of nothing while believing
// they were protected. Hence `isMfaRequired` below tests status === verified,
// and nothing else in this app calls a factor "enabled" before that.

export type EnrollTotpResponse = {
    id: string;
    type: string;
    friendly_name?: string | null;
    totp: {
        /** SVG or data-URI QR code rendered by Supabase. */
        qr_code: string;
        /** Base32 secret, for manual entry when the QR cannot be scanned. */
        secret: string;
        uri: string;
    };
};

export type ChallengeResponse = { id: string; expires_at?: number };

/** Starts TOTP enrolment. The returned factor is unverified until verifyFactor. */
export async function enrollTotpFactor(accessToken: string, friendlyName: string) {
    return request<EnrollTotpResponse>("/factors", {
        method: "POST",
        body: { factor_type: "totp", friendly_name: friendlyName },
        accessToken,
    });
}

/** Opens a challenge against an enrolled factor. */
export async function challengeFactor(accessToken: string, factorId: string) {
    return request<ChallengeResponse>(`/factors/${factorId}/challenge`, {
        method: "POST",
        accessToken,
    });
}

/**
 * Answers a challenge with the 6-digit code.
 *
 * Returns a NEW session at aal2 — the caller must replace whatever session it
 * was holding with this one, or the user stays at aal1 and every subsequent
 * assurance check fails.
 */
export async function verifyFactor(
    accessToken: string,
    factorId: string,
    challengeId: string,
    code: string
) {
    return request<SupabaseSession>(`/factors/${factorId}/verify`, {
        method: "POST",
        body: { challenge_id: challengeId, code },
        accessToken,
    });
}

export async function unenrollFactor(accessToken: string, factorId: string) {
    return request<{ id: string }>(`/factors/${factorId}`, {
        method: "DELETE",
        accessToken,
    });
}

/** Every factor on the account, verified or not. */
export async function listFactors(accessToken: string): Promise<SupabaseFactor[]> {
    const user = await getUser(accessToken);
    return user.factors ?? [];
}

/** The verified TOTP factor gating sign-in, or null when 2FA is off. */
export function findVerifiedTotpFactor(factors: SupabaseFactor[]): SupabaseFactor | null {
    return (
        factors.find((f) => f.factor_type === "totp" && f.status === "verified") ?? null
    );
}

/** Exchanges a refresh token for a fresh session. */
export async function refreshSession(refreshToken: string) {
    return request<SupabaseSession>("/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: refreshToken },
    });
}

/**
 * Revokes the Supabase session — the wire-level equivalent of
 * `supabase.auth.signOut()`.
 *
 * scope:
 *   global (default) — revokes every refresh token for the user, signing them
 *                      out everywhere. This is supabase-js's default.
 *   local            — revokes only the session behind this access token.
 *
 * Requires a NON-expired access token; Supabase access tokens last one hour
 * while our app session lasts eight, so the caller is expected to refresh first
 * (see AuthService.signOut).
 */
export async function signOut(accessToken: string, scope: "global" | "local" = "global") {
    await request<unknown>(`/logout?scope=${scope}`, { method: "POST", accessToken });
}

// ─── OAuth (PKCE) ────────────────────────────────────────────────────

// The PKCE verifier cookie name lives in lib/auth/session.ts alongside the
// other auth cookie names, so sign-out has a single list to clear.

/**
 * Supabase's provider slugs. Note that Microsoft is `azure`, not `microsoft` —
 * getting this wrong yields an opaque "Unsupported provider" redirect.
 */
export const OAUTH_PROVIDERS = {
    google: "google",
    microsoft: "azure",
} as const;

export type OAuthProviderKey = keyof typeof OAUTH_PROVIDERS;

export function isOAuthProviderKey(value: string): value is OAuthProviderKey {
    return Object.prototype.hasOwnProperty.call(OAUTH_PROVIDERS, value);
}

/**
 * Per-provider scope overrides.
 *
 * Microsoft is the one that needs this. Entra ID will happily issue a token
 * with no email claim under its default scopes, and GoTrue then rejects the
 * code exchange with "Error getting user email from external provider" —
 * *after* the user has already signed in and consented, so it presents as a
 * broken callback rather than as a missing scope. Asking for `email` up front
 * is what Supabase's own Azure documentation prescribes.
 *
 * Google returns the email under its defaults, so it gets no override.
 */
export const OAUTH_SCOPES: Partial<Record<OAuthProviderKey, string>> = {
    microsoft: "email",
};

/**
 * The `external` map from GET /auth/v1/settings — which providers the project
 * actually has switched on. Keyed by Supabase's slug (so `azure`, not
 * `microsoft`).
 */
export type GoTrueSettings = { external?: Record<string, boolean> } | null | undefined;

/**
 * Whether `provider` is enabled, given a settings payload.
 *
 * Fails OPEN. This lookup exists only to turn a dead-end Supabase error page
 * into a sentence on our own sign-in page; if the payload is missing, malformed
 * or from a GoTrue version that renames the field, the right move is to let the
 * authorize request proceed and have Supabase be the judge — never to block a
 * login that would otherwise have worked.
 */
export function readEnabledProviders(
    settings: GoTrueSettings,
    provider: OAuthProviderKey
): boolean {
    const external = settings?.external;
    if (!external || typeof external !== "object") return true;

    const value = external[OAUTH_PROVIDERS[provider]];
    return typeof value === "boolean" ? value : true;
}

/**
 * Cached because every sign-in click would otherwise pay a round trip to
 * Supabase before the redirect. Sixty seconds is short enough that flipping the
 * provider on in the dashboard takes effect while you are still looking at the
 * page.
 */
let settingsCache: { value: GoTrueSettings; expiresAt: number } | null = null;

export async function fetchGoTrueSettings(): Promise<GoTrueSettings> {
    if (settingsCache && settingsCache.expiresAt > Date.now()) return settingsCache.value;

    try {
        const value = await request<GoTrueSettings>("/settings", { method: "GET" });
        settingsCache = { value, expiresAt: Date.now() + 60_000 };
        return value;
    } catch (error) {
        authDebug("could not read /auth/v1/settings; skipping the provider check", {
            error: error instanceof Error ? error.message : String(error),
        });
        return null;
    }
}

/** Whether the Supabase dashboard has this provider enabled. Fails open. */
export async function isProviderEnabled(provider: OAuthProviderKey): Promise<boolean> {
    return readEnabledProviders(await fetchGoTrueSettings(), provider);
}

function base64Url(input: Buffer) {
    return input.toString("base64url");
}

/** PKCE verifier: 43–128 chars of unreserved characters. */
export function createCodeVerifier() {
    return base64Url(randomBytes(64));
}

/** S256 challenge = base64url(sha256(verifier)), unpadded. */
export function createCodeChallenge(verifier: string) {
    return base64Url(createHash("sha256").update(verifier).digest());
}

export function buildAuthorizeUrl(options: {
    provider: OAuthProviderKey;
    redirectTo: string;
    codeChallenge: string;
    scopes?: string;
}) {
    const { url } = config();

    const authorize = new URL(`${url}/auth/v1/authorize`);
    authorize.searchParams.set("provider", OAUTH_PROVIDERS[options.provider]);
    authorize.searchParams.set("redirect_to", options.redirectTo);
    authorize.searchParams.set("code_challenge", options.codeChallenge);
    authorize.searchParams.set("code_challenge_method", "S256");

    // Explicit scopes win; otherwise fall back to the provider's own
    // requirement (see OAUTH_SCOPES — Microsoft needs `email`).
    const scopes = options.scopes ?? OAUTH_SCOPES[options.provider];
    if (scopes) authorize.searchParams.set("scopes", scopes);

    return authorize.toString();
}

/** Exchanges the ?code= from the OAuth callback for a session. */
export async function exchangeCodeForSession(authCode: string, codeVerifier: string) {
    return request<SupabaseSession>("/token?grant_type=pkce", {
        method: "POST",
        body: { auth_code: authCode, code_verifier: codeVerifier },
    });
}
