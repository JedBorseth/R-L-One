import { createFileRoute } from "@tanstack/react-router";
import { forwardToBackend } from "@/server/backend";

/**
 * Same-origin proxy for the browser's AtomRpc client: forwards to the private BACKEND
 * worker with the signed-in user (`forwardToBackend`).
 */
export const Route = createFileRoute("/rpc")({
  server: {
    handlers: {
      ANY: ({ request }) => forwardToBackend(request),
    },
  },
});
