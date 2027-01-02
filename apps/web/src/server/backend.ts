import { env } from "cloudflare:workers";
import { CALLER_HEADER, STAFF_USER_HEADER } from "@rl-one/domain";
import { sessionUserFor, staffUserHeaderValue } from "./auth.ts";

/**
 * Forwards a browser's request to the private BACKEND worker (`/rpc`, `/files/…`), which browsers
 * can't reach: the backend stays off the public internet and there is no CORS to configure.
 *
 * It passes the signed-in user and their permissions on in `x-rl-one-user`, and the backend refuses
 * calls those don't cover. It always drops the browser's own copy of that header, so only this code
 * can set it, and of `x-rl-one-via`, which only the MCP endpoint sets. Requests without a session
 * still go on: the backend refuses staff calls, and customer RPCs (order-status links) don't need a
 * user. Bodies are streamed, not read.
 *
 * A call that changes something must come from RL One's own pages (`fromAnotherSite`), so another
 * site can't make a signed-in browser send one.
 */
export const forwardToBackend = async (request: Request): Promise<Response> => {
  const refused = refusedAsForeign(request);
  if (refused) return refused;
  const headers = new Headers(request.headers);
  headers.delete(STAFF_USER_HEADER);
  headers.delete(CALLER_HEADER);
  headers.delete("cookie");

  const user = await sessionUserFor(request.headers);
  if (user) headers.set(STAFF_USER_HEADER, staffUserHeaderValue(user));
  return compressible(await env.BACKEND.fetch(new Request(request, { headers })));
};

/** The refusal of a call that changes something and came from another site's page, if it is one. */
const refusedAsForeign = (request: Request): Response | undefined =>
  request.method !== "GET" && request.method !== "HEAD" && fromAnotherSite(request)
    ? new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } })
    : undefined;

/** For a server function a browser may post to: refuses other sites, as `/rpc` does. */
export const refuseOtherSites = (request: Request): void => {
  const refused = refusedAsForeign(request);
  if (refused) throw refused;
};

/**
 * Batched RPC answers stream as newline-delimited JSON, a type Cloudflare doesn't compress. So they
 * go out labelled as JSON, which it does; the browser's client reads them in the format it asked
 * for.
 */
const compressible = (response: Response): Response => {
  if (!response.headers.get("content-type")?.startsWith("application/x-ndjson")) return response;
  const headers = new Headers(response.headers);
  headers.set("content-type", "application/json");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

/**
 * Whether a browser sent `request` from a page that isn't RL One's: by `Sec-Fetch-Site`, or by
 * `Origin` from a browser that doesn't send it. The session cookie is `SameSite=Lax`, which doesn't
 * keep it off posts from another address on the same site (another `*.workers.dev` Worker, or
 * staging under `rl-one.com`). Requests no page made (tests, scripts) carry neither header and are
 * let through: they hold no one else's cookie.
 */
export const fromAnotherSite = (request: Request): boolean => {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
};
