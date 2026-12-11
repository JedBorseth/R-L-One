import { createFileRoute } from "@tanstack/react-router";
import { getAuth } from "@/server/auth";

/** Better Auth's endpoints: Microsoft sign-in and its callback, session, sign-out. */
export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => getAuth().handler(request),
      POST: ({ request }) => getAuth().handler(request),
    },
  },
});
