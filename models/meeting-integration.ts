import { z } from "zod";

export type ZoomConnectionDTO = {
    provider: "zoom";
    accountEmail: string | null;
    status: "connected" | "expired" | "error";
    lastError: string | null;
    connectedAt: string;
    lastCheckedAt: string | null;
};

export type ZoomIntegrationStatusResponse = {
    providers: {
        provider: "zoom";
        label: "Zoom";
        configured: boolean;
        missingEnv: string[];
    }[];
    connections: ZoomConnectionDTO[];
    storageError: string | null;
};

function isTimeZone(value: string) {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: value });
        return true;
    } catch {
        return false;
    }
}

export const CreateZoomMeetingSchema = z.object({
    title: z.string().trim().min(1, "Title is required").max(160),
    startAt: z.string().datetime({ offset: true }).refine((value) => Date.parse(value) > Date.now(), {
        message: "Meeting start must be in the future",
    }),
    durationMinutes: z.number().int().min(15).max(180),
    timeZone: z.string().trim().min(1).max(64).refine(isTimeZone, "Use a valid IANA time zone"),
});

export type CreateZoomMeetingInput = z.infer<typeof CreateZoomMeetingSchema>;

export type ZoomMeetingResult = {
    provider: "zoom";
    title: string;
    joinUrl: string;
    startAt: string;
    durationMinutes: number;
    timeZone: string;
};
