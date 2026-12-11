import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";

/**
 * Same-origin proxy for the browser's AtomRpc client. Browsers can't use a
 * service binding, so `/rpc` forwards to the private BACKEND worker. The
 * backend stays off the public internet and there is no CORS to configure.
 */
export const Route = createFileRoute("/rpc")({
  server: {
    handlers: {
      ANY: ({ request }) => env.BACKEND.fetch(request),
    },
  },
});
