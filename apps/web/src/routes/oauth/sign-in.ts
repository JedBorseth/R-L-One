import { createFileRoute } from "@tanstack/react-router";
import { authorizePathFor, signInPathFor } from "@/lib/oauth-query";

/**
 * Where Better Auth's OAuth server sends someone who isn't signed in (or must sign in again)
 * when Claude asks to connect (`loginPage` in `server/auth-options.ts`). It hands them to the
 * usual sign-in page, which brings them back to the authorize request once they are signed
 * in; with a session, that request goes on to `/oauth/consent`.
 */
export const Route = createFileRoute("/oauth/sign-in")({
  server: {
    handlers: {
      GET: ({ request }) =>
        new Response(null, {
          status: 302,
          headers: {
            location: signInPathFor(authorizePathFor(new URL(request.url).search)),
            "cache-control": "no-store",
          },
        }),
    },
  },
});
