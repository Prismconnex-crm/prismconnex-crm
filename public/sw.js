/* Web Push handler. Payloads are sent only by our authenticated notification worker. */
self.addEventListener("push", (event) => {
    if (!event.data) return;
    let payload;
    try { payload = event.data.json(); } catch { return; }
    const title = typeof payload.title === "string" ? payload.title : "PrismConnex";
    const options = {
        body: typeof payload.body === "string" ? payload.body : "You have a new notification.",
        icon: "/images/logo-mark-blue.png",
        badge: "/images/logo-mark-blue.png",
        data: { url: typeof payload.url === "string" ? payload.url : "/app" },
    };
    event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    let target;
    try {
        target = new URL(event.notification.data?.url || "/app", self.location.origin);
        if (target.origin !== self.location.origin) target = new URL("/app", self.location.origin);
    } catch { target = new URL("/app", self.location.origin); }
    event.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
        const existing = clients.find((client) => new URL(client.url).origin === self.location.origin);
        if (existing) { existing.navigate(target.href); return existing.focus(); }
        return self.clients.openWindow(target.href);
    }));
});
