import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { forwardToPostHog } from "@/server/analytics";

/**
 * The browser's usage analytics, passed on to PostHog (docs/analytics.md). Only the production
 * deploy turns analytics on (`POSTHOG_KEY`); elsewhere nothing calls this, and it is not found.
 */
export const Route = createFileRoute("/ingest/$")({
  server: {
    handlers: {
      ANY: ({ request }) =>
        env.POSTHOG_KEY ? forwardToPostHog(request) : new Response("Not found", { status: 404 }),
    },
  },
});
