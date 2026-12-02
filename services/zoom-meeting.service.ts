import type { TenantContext } from "@/lib/auth/tenant";
import { AuditService } from "@/lib/audit/audit.service";
import { classifyDbConnectionError } from "@/lib/db/connection-errors";
import { decryptSecret, encryptSecret } from "@/lib/integrations/token-crypto";
import { IntegrationConnectionRepository } from "@/repositories/integration-connection.repository";
import type {
    CreateZoomMeetingInput,
    ZoomConnectionDTO,
    ZoomIntegrationStatusResponse,
    ZoomMeetingResult,
} from "@/models/meeting-integration";
import { missingZoomEnv, ZOOM_SCOPE, zoomCredentials } from "@/lib/integrations/meetings/providers";
import { createZoomMeeting, exchangeZoomCode, refreshZoomToken } from "@/lib/integrations/meetings/zoom";
import { ZoomIntegrationError, zoomErrorMessage } from "@/lib/integrations/meetings/errors";
import { NotificationService } from "@/services/notification.service";

const CATEGORY = "video";
const PROVIDER = "zoom";
const EXPIRY_SKEW_MS = 60_000;

type ConnectionRow = NonNullable<Awaited<ReturnType<typeof IntegrationConnectionRepository.find>>>;
type RowUpdates = Parameters<typeof IntegrationConnectionRepository.update>[1];

function asDbError(error: unknown): ZoomIntegrationError {
    if (error instanceof ZoomIntegrationError) return error;
    const prismaCode = (error as { code?: string })?.code;
    const connection = classifyDbConnectionError(error);
    if (prismaCode === "P2021") return new ZoomIntegrationError("database_not_ready", prismaCode);
    if (connection) return new ZoomIntegrationError("database_unavailable", connection.code ?? undefined);
    console.error("[zoom] database operation failed", { prismaCode });
    return new ZoomIntegrationError("database_failed", prismaCode);
}

async function db<T>(operation: () => Promise<T>): Promise<T> {
    try {
        return await operation();
    } catch (error) {
        throw asDbError(error);
    }
}

function expiryFrom(expiresIn: number | undefined) {
    return expiresIn ? new Date(Date.now() + expiresIn * 1000) : null;
}

function toDTO(row: ConnectionRow): ZoomConnectionDTO {
    return {
        provider: "zoom",
        accountEmail: row.accountEmail,
        status: row.status as ZoomConnectionDTO["status"],
        lastError: row.lastError,
        connectedAt: row.connectedAt.toISOString(),
        lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    };
}

export class ZoomMeetingService {
    static async status(tenant: TenantContext): Promise<ZoomIntegrationStatusResponse> {
        const missingEnv = missingZoomEnv();
        const provider: ZoomIntegrationStatusResponse["providers"][number] = {
            provider: "zoom",
            label: "Zoom",
            configured: missingEnv.length === 0,
            missingEnv,
        };

        try {
            const rows = await IntegrationConnectionRepository.listForUser(
                tenant.workspaceId,
                tenant.userId,
                CATEGORY
            );
            return {
                providers: [provider],
                connections: rows.filter((row) => row.provider === PROVIDER).map(toDTO),
                storageError: null,
            };
        } catch (error) {
            const dbError = asDbError(error);
            return { providers: [provider], connections: [], storageError: zoomErrorMessage(dbError.code) };
        }
    }

    static assertStorageReady() {
        return db(() => IntegrationConnectionRepository.assertReady());
    }

    static async completeConnection(
        tenant: TenantContext,
        params: { code: string; redirectUri: string }
    ) {
        const { encryptionKey } = zoomCredentials();
        const tokens = await exchangeZoomCode(params.code, params.redirectUri);
        if (!tokens.refresh_token) {
            throw new ZoomIntegrationError("token_exchange_failed", "refresh token missing");
        }

        const row = await db(() =>
            IntegrationConnectionRepository.upsert({
                workspaceId: tenant.workspaceId,
                userId: tenant.userId,
                category: CATEGORY,
                provider: PROVIDER,
                accountEmail: null,
                scopes: tokens.scope ?? ZOOM_SCOPE,
                accessTokenEnc: encryptSecret(tokens.access_token, encryptionKey),
                refreshTokenEnc: encryptSecret(tokens.refresh_token!, encryptionKey),
                tokenExpiresAt: expiryFrom(tokens.expires_in),
            })
        );

        await AuditService.log(tenant.workspaceId, tenant.userId, "IntegrationConnection", row.id, "video.connect.zoom").catch(
            (error) => console.warn("[zoom] audit log failed (ignored)", String(error))
        );
        return toDTO(row);
    }

    private static async withAccessToken<T>(
        tenant: TenantContext,
        operation: (accessToken: string) => Promise<T>
    ): Promise<{ result: T; row: ConnectionRow }> {
        const row = await db(() =>
            IntegrationConnectionRepository.find(tenant.workspaceId, tenant.userId, PROVIDER)
        );
        if (!row || row.category !== CATEGORY) throw new ZoomIntegrationError("not_connected");

        const { encryptionKey } = zoomCredentials();
        const updates: RowUpdates = {};
        const refresh = async () => {
            if (!row.refreshTokenEnc) throw new ZoomIntegrationError("token_expired", "refresh token missing");
            let refreshToken: string;
            try {
                refreshToken = decryptSecret(row.refreshTokenEnc, encryptionKey);
            } catch {
                throw new ZoomIntegrationError("token_expired", "refresh token could not be decrypted");
            }
            const tokens = await refreshZoomToken(refreshToken);
            if (!tokens.refresh_token) throw new ZoomIntegrationError("token_expired", "rotated refresh token missing");
            updates.accessTokenEnc = encryptSecret(tokens.access_token, encryptionKey);
            updates.refreshTokenEnc = encryptSecret(tokens.refresh_token, encryptionKey);
            updates.tokenExpiresAt = expiryFrom(tokens.expires_in);
            return tokens.access_token;
        };

        try {
            let accessToken: string;
            const expiresSoon = !row.tokenExpiresAt || row.tokenExpiresAt.getTime() <= Date.now() + EXPIRY_SKEW_MS;
            if (expiresSoon) {
                accessToken = await refresh();
            } else {
                try {
                    accessToken = decryptSecret(row.accessTokenEnc, encryptionKey);
                } catch {
                    accessToken = await refresh();
                }
            }

            let result: T;
            try {
                result = await operation(accessToken);
            } catch (error) {
                if (!(error instanceof ZoomIntegrationError) || error.code !== "token_expired" || updates.accessTokenEnc) {
                    throw error;
                }
                result = await operation(await refresh());
            }

            if (Object.keys(updates).length) await db(() => IntegrationConnectionRepository.update(row.id, updates));
            return { result, row };
        } catch (error) {
            const failure = asDbError(error);
            if (failure.code === "token_expired" || failure.code === "permission_denied") {
                await IntegrationConnectionRepository.update(row.id, {
                    status: failure.code === "token_expired" ? "expired" : "error",
                    lastError: zoomErrorMessage(failure.code),
                    lastCheckedAt: new Date(),
                }).catch(() => undefined);
            }
            throw failure;
        }
    }

    static async createMeeting(tenant: TenantContext, input: CreateZoomMeetingInput): Promise<ZoomMeetingResult> {
        const { result, row } = await this.withAccessToken(tenant, (token) => createZoomMeeting(token, input));
        await AuditService.log(tenant.workspaceId, tenant.userId, "IntegrationConnection", row.id, "video.meeting.create.zoom").catch(
            (error) => console.warn("[zoom] audit log failed (ignored)", String(error))
        );
        const startAt = new Date(input.startAt).toISOString();
        await NotificationService.create(tenant, {
            recipientId: tenant.userId, type: "meeting.scheduled",
            eventKey: `meeting:zoom:${result}:${startAt}:scheduled`,
            title: "Zoom meeting scheduled",
            description: `${input.title} · ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: input.timeZone }).format(new Date(startAt))} · Meeting link: ${result}`,
            href: `/app/meetings?meetingUrl=${encodeURIComponent(result)}&title=${encodeURIComponent(input.title)}`,
        }).catch((error) => console.warn("[notifications] Zoom meeting notice failed", error instanceof Error ? error.message : "unknown"));
        return {
            provider: "zoom",
            title: input.title,
            joinUrl: result,
            startAt: new Date(input.startAt).toISOString(),
            durationMinutes: input.durationMinutes,
            timeZone: input.timeZone,
        };
    }
}
