import { createFileRoute } from "@tanstack/react-router";
import { forwardToBackend } from "@/server/backend";

/**
 * File content (docs/attachments.md): uploads and downloads of attachments, streamed to and
 * from the backend with the signed-in user (`forwardToBackend`), which checks the record's
 * permissions. Plain addresses, so a picture, a PDF frame or a download link can point here.
 */
export const Route = createFileRoute("/files/$")({
  server: {
    handlers: {
      GET: ({ request }) => forwardToBackend(request),
      POST: ({ request }) => forwardToBackend(request),
    },
  },
});
