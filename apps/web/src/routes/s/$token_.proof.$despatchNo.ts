import { createFileRoute } from "@tanstack/react-router";
import { orderStatusProof } from "@/server/order-status-proof";

/**
 * A signed proof of delivery the order-status page links to: a plain address, so it opens
 * without JavaScript. The token is the only key, as on the page (docs/auth.md).
 */
export const Route = createFileRoute("/s/$token_/proof/$despatchNo")({
  server: {
    handlers: {
      GET: ({ params }) => orderStatusProof(params.token, params.despatchNo),
    },
  },
});
