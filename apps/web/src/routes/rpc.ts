import { env } from "cloudflare:workers";
import { STAFF_USER_HEADER } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { sessionUserFor } from "@/server/auth";

/**
 * Same-origin proxy for the browser's AtomRpc client. Browsers can't use a
 * service binding, so `/rpc` forwards to the private BACKEND worker. The
 * backend stays off the public internet and there is no CORS to configure.
 *
 * The proxy also checks the session cookie, looks up the user's roles, and
 * passes the user and their permissions on in `x-rl-one-user`; the backend
 * refuses calls those permissions don't cover. It always drops the browser's
 * own copy of that header, so only this code can set it. Requests without a
 * session are still forwarded: the backend's `Authentication` middleware
 * refuses staff RPCs, and customer RPCs (order-status links) don't need a user.
 * A request without a session cookie is forwarded straight away, without
 * building Better Auth.
 */
export const Route = createFileRoute("/rpc")({
  server: {
    handlers: {
      ANY: async ({ request }) => {
        const headers = new Headers(request.headers);
        headers.delete(STAFF_USER_HEADER);
        headers.delete("cookie");

        const user = await sessionUserFor(request.headers);
        if (user) {
          const { id, email, name, roles, permissions, previewRole } = user;
          headers.set(
            STAFF_USER_HEADER,
            JSON.stringify({ id, email, name, roles, permissions, previewRole }),
          );
        }
        return env.BACKEND.fetch(new Request(request, { headers }));
      },
    },
  },
});
