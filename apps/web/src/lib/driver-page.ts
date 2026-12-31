/**
 * Driver mode's page and its files, kept on a driver's phone so it opens with no signal
 * (docs/transport.md, "Driver mode"). The service worker (`public/sw.js`, which has the same
 * names) hands them out when the server can't be reached; the day's stops are kept by
 * `components/driver/device.ts`. Nothing here may import Effect: signing out uses it too.
 */
const CACHE = "rl-one-driver";
const PAGE = "/driver";
/** Kept when driver mode is the user's home, so the installed app opens it offline too. */
const IS_HOME = "/driver?home";

/** Where `device.ts` keeps the last day loaded. */
export const DRIVER_DAY_KEY = "rl-one:driver-day";

const canKeep = () => typeof window !== "undefined" && "caches" in window;

/**
 * The files a page asks for: its scripts, preloads, styles and fonts. The import map names every
 * file of RL One, so it is left out.
 */
export const pageFiles = (html: string): ReadonlyArray<string> => [
  ...new Set(
    html
      .replace(/<script type="importmap">[\s\S]*?<\/script>/g, "")
      .match(/\/assets\/[\w.$@~%+-]+\.(?:js|css|woff2)/g) ?? [],
  ),
];

/** Keeps driver mode as the server has it now, in place of what was kept before. */
export async function keepDriverPage(isHome: boolean): Promise<void> {
  if (!canKeep()) return;
  const page = await fetch(PAGE, { headers: { Accept: "text/html" } });
  if (!page.ok || page.redirected) return;
  const loaded = performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name, window.location.origin))
    .filter((url) => url.origin === window.location.origin && url.pathname.startsWith("/assets/"))
    .map((url) => url.pathname);
  const files = new Set([...pageFiles(await page.clone().text()), ...loaded]);
  const cache = await caches.open(CACHE);
  // The files first: a page kept without one of them would open blank.
  await Promise.all(
    [...files].map(async (file) => {
      if (await cache.match(file, { ignoreVary: true })) return;
      const response = await fetch(file);
      if (response.ok) await cache.put(file, response);
    }),
  );
  await cache.put(PAGE, page);
  if (isHome) await cache.put(IS_HOME, new Response("yes"));
  else await cache.delete(IS_HOME);
  // What an earlier version used.
  for (const request of await cache.keys()) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/assets/") && !files.has(pathname)) await cache.delete(request);
  }
}

/** Forgets driver mode and its stops when the user signs out. Signed deliveries stay to be sent. */
export async function forgetDriverPage(): Promise<void> {
  try {
    localStorage.removeItem(DRIVER_DAY_KEY);
    if (canKeep()) await caches.delete(CACHE);
  } catch {
    // Storage is blocked, so nothing was kept.
  }
}
