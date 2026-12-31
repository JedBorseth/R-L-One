/*
 * RL One's service worker (docs/notifications.md). It shows the notifications the backend
 * pushes, opens the right page when one is clicked, and makes RL One installable as an app.
 *
 * It also opens driver mode where there is no signal (docs/transport.md, "Driver mode"), with the
 * page and files the driver's phone kept (src/lib/driver-page.ts). Everything else needs the
 * network, and every page is rendered fresh while there is one.
 */

self.addEventListener("install", (event) => {
  self.skipWaiting();
  // Where the browser knows how, calls to the server don't wait for this file to start.
  try {
    event
      .addRoutes?.({
        condition: {
          not: { or: [{ requestMode: "navigate" }, { urlPattern: "/assets/*" }] },
        },
        source: "network",
      })
      ?.catch(() => {});
  } catch {
    // An older browser: they pass through the listener below instead.
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** The names in src/lib/driver-page.ts. */
const DRIVER_CACHE = "rl-one-driver";
const DRIVER_PAGE = "/driver";
const DRIVER_IS_HOME = "/driver?home";
/** How long weak signal may hold up driver mode before the kept page opens instead. */
const DRIVER_WAIT_MS = 6_000;

const kept = async (key) => {
  try {
    if (!(await self.caches.has(DRIVER_CACHE))) return undefined;
    const cache = await self.caches.open(DRIVER_CACHE);
    return await cache.match(key, { ignoreVary: true });
  } catch {
    return undefined;
  }
};

/** The page `request` asks for, or driver mode as kept when the server can't be reached. */
const openPage = async (request, home) => {
  const page = home
    ? (await kept(DRIVER_IS_HOME)) && Response.redirect(DRIVER_PAGE, 302)
    : await kept(DRIVER_PAGE);
  if (!page) return fetch(request);
  let timer;
  try {
    const response = await Promise.race([
      fetch(request),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("No answer")), DRIVER_WAIT_MS);
      }),
    ]);
    // Sent elsewhere (to sign in): what was kept is no longer theirs to open.
    if (!home && response.type === "opaqueredirect") await self.caches.delete(DRIVER_CACHE);
    return response.status >= 500 ? page : response;
  } catch {
    return page;
  } finally {
    clearTimeout(timer);
  }
};

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (url.pathname === DRIVER_PAGE) event.respondWith(openPage(request, false));
    else if (url.pathname === "/") event.respondWith(openPage(request, true));
  } else if (url.pathname.startsWith("/assets/")) {
    // A file's name changes with what is in it, so a kept one is never out of date.
    event.respondWith(kept(url.href).then((file) => file ?? fetch(request)));
  }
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
