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
 */
export const forwardToBackend = async (request: Request): Promise<Response> => {
  const headers = new Headers(request.headers);
  headers.delete(STAFF_USER_HEADER);
  headers.delete(CALLER_HEADER);
  headers.delete("cookie");

  const user = await sessionUserFor(request.headers);
  if (user) headers.set(STAFF_USER_HEADER, staffUserHeaderValue(user));
  return env.BACKEND.fetch(new Request(request, { headers }));
};
