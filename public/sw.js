self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() || "" }; }
  const title = typeof payload.title === "string" ? payload.title : "Freyr alert";
  const options = {
    body: typeof payload.body === "string" ? payload.body : "A new trading alert is available.",
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    tag: typeof payload.tag === "string" ? payload.tag : "freyr-alert",
    renotify: false,
    data: { url: typeof payload.url === "string" ? payload.url : "/#alerts" },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requestedTarget = new URL(event.notification.data?.url || "/#alerts", self.location.origin);
  const target = requestedTarget.origin === self.location.origin ? requestedTarget.href : new URL("/#alerts", self.location.origin).href;
  event.waitUntil((async () => {
    const clientsList = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clientsList) {
      if ("focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
