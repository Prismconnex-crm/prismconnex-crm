import { describe, expect, it } from "vitest";
import { missingCalendarEnv } from "@/lib/integrations/calendar/providers";

describe("Microsoft integration configuration", () => {
    it("rejects copied instructional placeholders before starting OAuth", () => {
        expect(missingCalendarEnv("outlook", {
            MICROSOFT_CLIENT_ID: "paste-application-client-id",
            MICROSOFT_CLIENT_SECRET: "paste-client-secret-value",
            INTEGRATIONS_ENCRYPTION_KEY: "test-encryption-key-at-least-32-characters",
        })).toEqual(["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET"]);
    });
    it("accepts populated credentials for both Microsoft account types", () => {
        const env = {
            MICROSOFT_CLIENT_ID: "12345678-1234-1234-1234-123456789012",
            MICROSOFT_CLIENT_SECRET: "test-only-client-secret",
            INTEGRATIONS_ENCRYPTION_KEY: "test-encryption-key-at-least-32-characters",
        };
        expect(missingCalendarEnv("outlook", env)).toEqual([]);
        expect(missingCalendarEnv("microsoft365", env)).toEqual([]);
    });
});
