/** Where the browser's PostHog calls go: same-origin, so ad blockers leave them alone. */
export const INGEST_PATH = "/ingest";

/** PostHog's US cloud, where the project lives: events, and the SDK's own scripts. */
const API_HOST = "https://us.i.posthog.com";
const ASSET_HOST = "https://us-assets.i.posthog.com";

/**
 * Passes a browser's PostHog call (`/ingest/…`) on to PostHog (docs/analytics.md). The browser
 * then only ever talks to RL One. Cookies stay behind: PostHog needs none of RL One's, least of
 * all the session. The person's address goes on as `X-Forwarded-For`, which PostHog uses for
 * the rough location it shows, as it would if the browser called it directly.
 */
export const forwardToPostHog = async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  const path = url.pathname.slice(INGEST_PATH.length) || "/";
  const host = path.startsWith("/static/") || path.startsWith("/array/") ? ASSET_HOST : API_HOST;
  const headers = new Headers(request.headers);
  headers.delete("cookie");
  headers.delete("host");
  const ip = request.headers.get("cf-connecting-ip");
  if (ip) headers.set("x-forwarded-for", ip);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  return fetch(`${host}${path}${url.search}`, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: "manual",
  });
};
