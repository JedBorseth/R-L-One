import { env } from "cloudflare:workers";
import { CALLER_HEADER, STAFF_USER_HEADER } from "@rl-one/domain";
import { sessionUserFor, staffUserHeaderValue } from "./auth.ts";

/**
 * Forwards a browser's request to the private BACKEND worker (`/rpc`, `/files/…`). Browsers
 * can't use a service binding, so these same-origin routes pass requests on; the backend
 * stays off the public internet and there is no CORS to configure.
 *
 * It also checks the session cookie, looks up the user's roles, and passes the user and their
 * permissions on in `x-rl-one-user`; the backend refuses calls those permissions don't cover.
 * It always drops the browser's own copy of that header, so only this code can set it, and of
 * `x-rl-one-via`, which only the MCP endpoint sets.
 * Requests without a session are still forwarded: the backend refuses staff calls, and
 * customer RPCs (order-status links) don't need a user. A request without a session cookie
 * is forwarded straight away, without building Better Auth. Bodies are streamed, not read.
 *
 * A call that changes something must come from RL One's own pages (`fromAnotherSite`), so
 * another site can't make a signed-in browser send one.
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
 * Batched RPC answers (`rpc-client.ts`) stream as newline-delimited JSON, a type Cloudflare
 * doesn't compress, though they are as large as plain JSON answers. So they go out labelled
 * as JSON, which it does compress; the browser's client reads them in the format it asked for.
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
 * Whether a browser sent `request` from a page that isn't RL One's: by `Sec-Fetch-Site`, or
 * by `Origin` from a browser that doesn't send it. The session cookie is `SameSite=Lax`, which
 * already keeps it off posts from other sites, but not off those from another address on the
 * same site (another `*.workers.dev` Worker of the same account, or staging under `rl-one.com`). Requests a browser page
 * didn't make (tests, scripts) carry neither header and are let through: they hold no one
 * else's cookie.
 */
export const fromAnotherSite = (request: Request): boolean => {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) return site !== "same-origin" && site !== "none";
  const origin = request.headers.get("origin");
  return origin !== null && origin !== new URL(request.url).origin;
};
