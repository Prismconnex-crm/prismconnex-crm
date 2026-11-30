import { decryptSecret, encryptSecret } from "@/lib/integrations/token-crypto";
import { ZoomIntegrationError } from "./errors";
import { ZOOM_STATE_MAX_AGE_SECONDS } from "./providers";

export type ZoomStatePayload = {
    state: string;
    userId: string;
    workspaceId: string;
    redirectUri: string;
    issuedAt: number;
};

export function sealZoomState(payload: ZoomStatePayload, key: string) {
    return encryptSecret(JSON.stringify(payload), key);
}

export function openZoomState(sealed: string | undefined, key: string): ZoomStatePayload {
    if (!sealed) throw new ZoomIntegrationError("invalid_state", "state cookie missing");
    let payload: ZoomStatePayload;
    try {
        payload = JSON.parse(decryptSecret(sealed, key)) as ZoomStatePayload;
    } catch {
        throw new ZoomIntegrationError("invalid_state", "state cookie unreadable");
    }
    const now = Date.now();
    if (
        !payload ||
        typeof payload.state !== "string" ||
        typeof payload.userId !== "string" ||
        typeof payload.workspaceId !== "string" ||
        typeof payload.redirectUri !== "string" ||
        typeof payload.issuedAt !== "number" ||
        now - payload.issuedAt > ZOOM_STATE_MAX_AGE_SECONDS * 1000 ||
        payload.issuedAt > now + 60_000
    ) {
        throw new ZoomIntegrationError("invalid_state", "state cookie expired or malformed");
    }
    return payload;
}
