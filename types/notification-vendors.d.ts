declare module "web-push" {
    type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };
    export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
    export function sendNotification(subscription: Subscription, payload: string): Promise<unknown>;
}

declare module "nodemailer" {
    const nodemailer: {
        createTransport(options: {
            host: string; port: number; secure: boolean;
            auth?: { user: string; pass: string };
        }): { sendMail(options: { from: string; to: string; subject: string; text: string }): Promise<unknown> };
    };
    export default nodemailer;
}
