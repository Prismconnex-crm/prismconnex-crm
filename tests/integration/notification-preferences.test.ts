import { describe, expect, it } from "vitest";
import { UpdateNotificationsSchema } from "@/models/profile";
import { PushSubscriptionSchema } from "@/models/notification";

describe("notification preferences", () => {
    it("persists meeting and message delivery choices alongside existing preferences", () => {
        const parsed = UpdateNotificationsSchema.parse({
            notifyEmail: true,
            notifySms: false,
            notifyPush: true,
            notifyNewLead: true,
            notifyNewCustomer: true,
            notifyDeal: true,
            notifyTask: false,
            notifySystem: true,
            notifyMeeting: false,
            notifyMessage: true,
        });

        expect(parsed).toMatchObject({ notifyMeeting: false, notifyMessage: true, notifyTask: false });
    });
});

describe("browser push subscription validation", () => {
    const keys = { p256dh: "x".repeat(32), auth: "a".repeat(20) };
    it("accepts HTTPS endpoints from supported push services", () => {
        expect(PushSubscriptionSchema.safeParse({ endpoint: "https://fcm.googleapis.com/fcm/send/subscription", keys }).success).toBe(true);
    });
    it("rejects insecure or arbitrary endpoints to prevent server-side request abuse", () => {
        expect(PushSubscriptionSchema.safeParse({ endpoint: "http://fcm.googleapis.com/send", keys }).success).toBe(false);
        expect(PushSubscriptionSchema.safeParse({ endpoint: "https://localhost/endpoint", keys }).success).toBe(false);
    });
});
