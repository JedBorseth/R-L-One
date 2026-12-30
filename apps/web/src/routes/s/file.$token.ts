import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { emailedFile } from "@/server/emailed-file";

/**
 * A file an email linked to instead of attaching it (docs/email.md, "Too big to attach"): a
 * plain address, so it opens without JavaScript. The token is the only key (docs/auth.md).
 */
export const Route = createFileRoute("/s/file/$token")({
  server: {
    handlers: {
      GET: ({ params }) => emailedFile((request) => env.BACKEND.fetch(request), params.token),
    },
  },
});
