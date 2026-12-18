import { createFileRoute } from "@tanstack/react-router";
import { forwardToPostHog } from "@/server/analytics";

/**
 * The browser's usage analytics, passed on to PostHog (docs/analytics.md). Only the production
 * deploy turns analytics on; elsewhere nothing calls this.
 */
export const Route = createFileRoute("/ingest/$")({
  server: {
    handlers: {
      ANY: ({ request }) => forwardToPostHog(request),
    },
  },
});
