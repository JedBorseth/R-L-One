import { createFileRoute } from "@tanstack/react-router";
import { withAuth } from "@/server/auth";

/** Better Auth's endpoints: Microsoft sign-in and its callback, session, sign-out. */
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => withAuth((auth) => auth.handler(request)),
      POST: ({ request }) => withAuth((auth) => auth.handler(request)),
    },
  },
});
