import { createFileRoute } from "@tanstack/react-router";
import { sessionUserFor } from "@/server/auth";
import { liveAnswer } from "@/server/live";

/**
 * How a staff browser keeps its screens up to date (`lib/live-updates.ts`): whether the
 * database has changed, and a sealed query to follow the changes with. Active staff only.
 * The sealed query works for anyone who holds it until it lapses, so it is never cached.
 */
export const Route = createFileRoute("/api/live")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        const user = await sessionUserFor(request.headers);
        if (!user) return new Response("Signed out", { status: 401, headers });
        if (user.status !== "active") return new Response("No access", { status: 403, headers });
        return Response.json(await liveAnswer(), { headers });
      },
    },
  },
});
