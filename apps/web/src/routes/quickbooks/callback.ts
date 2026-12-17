import { createFileRoute } from "@tanstack/react-router";
import { forwardToBackend } from "@/server/backend";

/**
 * Where Intuit sends an admin back after they approve RL One on QuickBooks's page
 * (docs/quickbooks.md). Forwarded to the backend with the signed-in user, which finishes the
 * connection and redirects to Setup > QuickBooks.
 */
export const Route = createFileRoute("/quickbooks/callback")({
  server: {
    handlers: {
      GET: ({ request }) => forwardToBackend(request),
    },
  },
});
