import { env } from "cloudflare:workers";
import { createFileRoute } from "@tanstack/react-router";
import { mcpResource, withAuth } from "@/server/auth";
import {
  authorizationServerMetadata,
  DISCOVERY_CORS_HEADERS,
  protectedResourceMetadata,
} from "@/server/bearer";

/** Where MCP clients look for the MCP endpoint's metadata (RFC 9728 §3.1). */
const PROTECTED_RESOURCE_PATHS: ReadonlySet<string> = new Set([
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
]);

/**
 * Where MCP clients look for the authorization server's metadata. The issuer is Better Auth
 * at `/api/auth`, so RFC 8414 puts it at the first; some clients try the root, and Better Auth
 * itself answers at `/api/auth/.well-known/oauth-authorization-server` (`/api/auth/$`).
 */
const AUTHORIZATION_SERVER_PATHS: ReadonlySet<string> = new Set([
  "/.well-known/oauth-authorization-server/api/auth",
  "/.well-known/oauth-authorization-server",
]);

const notFound = () => new Response("Not found", { status: 404 });

/**
 * OAuth discovery for the MCP endpoint (docs/mcp.md), so Claude can find where staff sign in.
 * Public, and answered with CORS for browser-based MCP clients. Anything else under
 * `/.well-known/` is not found, as is everything here while OAuth is off (no BETTER_AUTH_URL).
 */
export const Route = createFileRoute("/.well-known/$")({
  server: {
    handlers: {
      ANY: async ({ request }) => {
        const path = new URL(request.url).pathname.replace(/\/+$/, "");
        const known = PROTECTED_RESOURCE_PATHS.has(path) || AUTHORIZATION_SERVER_PATHS.has(path);
        if (!known || !env.BETTER_AUTH_URL) return notFound();
        if (request.method === "OPTIONS") {
          return new Response(null, { status: 204, headers: DISCOVERY_CORS_HEADERS });
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
          return new Response(null, {
            status: 405,
            headers: { Allow: "GET, HEAD, OPTIONS", ...DISCOVERY_CORS_HEADERS },
          });
        }
        if (AUTHORIZATION_SERVER_PATHS.has(path)) {
          return withAuth((auth) => authorizationServerMetadata(auth, request));
        }
        const metadata = await withAuth((auth) =>
          protectedResourceMetadata(auth, mcpResource(request)),
        );
        return Response.json(metadata, {
          headers: { "Cache-Control": "public, max-age=300", ...DISCOVERY_CORS_HEADERS },
        });
      },
    },
  },
});
