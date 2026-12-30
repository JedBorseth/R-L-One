import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { configuredAdmins } from "@/server/access";
import { withAuth } from "@/server/auth";
import { answerFileLink } from "@/server/mcp/file-links";

/**
 * A short-lived address for one file that Claude was given by a tool (docs/mcp.md, "Files").
 * The signed token is the only key: there is no session, so it can be used from a terminal.
 */
const answer = ({ request, params }: { request: Request; params: { token: string } }) =>
  withAuth((_auth, pool) =>
    answerFileLink(request, params.token, {
      secret: env.BETTER_AUTH_SECRET,
      pool,
      admins: configuredAdmins(),
      backend: (forwarded) => env.BACKEND.fetch(forwarded),
    }),
  );

export const Route = createFileRoute("/files/link/$token")({
  server: { handlers: { GET: answer, POST: answer } },
});
