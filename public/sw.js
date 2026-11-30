/* SayTwist service worker: web push only. It caches nothing and never touches
 * page requests, so it cannot serve stale pages or interfere with ads. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (_error) {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title : "SayTwist";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: typeof data.tag === "string" ? data.tag : "daily-twist",
    data: { url: typeof data.url === "string" ? data.url : "/" },
  };
  // iOS and Chrome both require a visible notification for every push.
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "/";
  let target;
  try {
    target = new URL(raw, self.location.origin);
  } catch (_error) {
    target = new URL("/", self.location.origin);
  }
  if (target.origin !== self.location.origin) target = new URL("/", self.location.origin);
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if (client.url.startsWith(self.location.origin) && "navigate" in client) {
          return client.navigate(target.href).then((c) => (c ? c.focus() : undefined));
        }
      }
      return self.clients.openWindow(target.href);
    }),
  );
});
