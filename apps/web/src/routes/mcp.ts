import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { staffUserForBearer } from "@/server/auth";
import { makeMcpHandler } from "@/server/mcp/server";

/**
 * The MCP endpoint staff add to Claude as a connector (docs/mcp.md). The bearer token
 * (issued by Better Auth's OAuth server after a Microsoft sign-in and consent) gives the
 * member of staff, resolved to their roles and permissions as `/rpc` does; each tool call
 * then goes to the private backend as them. Without a valid token it answers 401 with the
 * header that points Claude at `/.well-known/oauth-protected-resource`.
 */
const handler = makeMcpHandler({
  authenticate: async (request) => {
    const auth = await staffUserForBearer(request);
    return auth.ok ? { ok: true, user: auth.user, scopes: auth.scopes } : auth;
  },
  backend: (request) => env.BACKEND.fetch(request),
  version: env.STAGE,
  secret: env.BETTER_AUTH_SECRET,
});

export const Route = createFileRoute("/mcp")({
  server: {
    handlers: {
      ANY: ({ request }) => handler(request),
    },
  },
});
