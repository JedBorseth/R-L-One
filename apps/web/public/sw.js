/*
 * RL One's service worker (docs/notifications.md). It shows the notifications the backend
 * pushes, opens the right page when one is clicked, and makes RL One installable as an app.
 * It caches nothing: RL One needs the network, and every page is rendered fresh.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** What a push carries: see `PushMessage` in apps/server/src/notifications/NotificationRepo.ts. */
const readMessage = (event) => {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch {
    return { body: event.data.text() };
  }
};

self.addEventListener("push", (event) => {
  const message = readMessage(event);
  const shown = self.registration.showNotification(message.title || "RL One", {
    body: message.body || "",
    tag: message.tag || undefined,
    // A newer notification about the same record still makes a sound.
    renotify: Boolean(message.tag),
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    data: { url: message.url ?? "/" },
  });
  const badge =
    typeof message.unread === "number" && "setAppBadge" in self.navigator
      ? self.navigator.setAppBadge(message.unread).catch(() => {})
      : Promise.resolve();
  event.waitUntil(Promise.all([shown, badge]));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // An alert to everyone has no page: RL One comes to the front where it was.
  const page = event.notification.data?.url;
  const url = new URL(page || "/", self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        // The page moves there itself (`useServiceWorkerMessages`), keeping what it has loaded.
        await open.focus();
        if (page === "") return;
        open.postMessage({ type: "rl-one:open", url: url.pathname + url.search + url.hash });
        return;
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
