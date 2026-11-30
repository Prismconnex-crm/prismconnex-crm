import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/integrations/token-crypto";
import { buildGmailAuthorizeUrl, openGmailState, GMAIL_SCOPE, verifyGmailAccess } from "@/lib/integrations/gmail/oauth";

const key = "test-only-encryption-key-at-least-32-characters";
const state = () => ({ state: "nonce", verifier: "verifier", userId: "u1", workspaceId: "w1", redirectUri: "http://localhost:3000/api/integrations/gmail/callback", issuedAt: Date.now() });
afterEach(() => vi.unstubAllGlobals());

describe("Gmail connection OAuth", () => {
    it("requests read and send access without modify or delete access", () => {
        const url = new URL(buildGmailAuthorizeUrl({ clientId: "client", redirectUri: state().redirectUri, state: "nonce", codeChallenge: "challenge" }));
        expect(url.searchParams.get("scope")?.split(" ")).toEqual(["openid", "email", ...GMAIL_SCOPE.split(" ")]);
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        expect(url.searchParams.get("access_type")).toBe("offline");
        expect(url.searchParams.get("include_granted_scopes")).toBeNull();
    });
    it("accepts valid encrypted state", () => {
        const payload = state();
        expect(openGmailState(encryptSecret(JSON.stringify(payload), key), key)).toEqual(payload);
    });
    it.each([
        { issuedAt: Date.now() - 11 * 60_000 }, { issuedAt: Date.now() + 60_000 },
        { issuedAt: null }, { userId: "" }, { workspaceId: null }, { verifier: "" },
    ])("rejects expired or malformed state: %j", (override) => {
        expect(() => openGmailState(encryptSecret(JSON.stringify({ ...state(), ...override }), key), key)).toThrow();
    });
    it("rejects tampered state", () => {
        expect(() => openGmailState("tampered", key)).toThrow();
    });
    it("verifies the Gmail API and obtains a verified account email", async () => {
        const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ labels: [] })).mockResolvedValueOnce(Response.json({ email: "me@gmail.com", email_verified: true }));
        vi.stubGlobal("fetch", fetchMock);
        await expect(verifyGmailAccess("token")).resolves.toBe("me@gmail.com");
        expect(fetchMock.mock.calls[0][0]).toBe("https://gmail.googleapis.com/gmail/v1/users/me/labels");
    });
    it("does not accept an identity-only connection when Gmail API access fails", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 403 })));
        await expect(verifyGmailAccess("token")).rejects.toMatchObject({ code: "permission_denied" });
    });
});
