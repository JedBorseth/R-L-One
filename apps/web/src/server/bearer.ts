import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { isOutsideOnly } from "@rl-one/domain";
import { isAPIError } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth/types";
import type { Pool } from "pg";
import { MCP_SCOPES } from "./auth-options.ts";
import { type SessionUser, staffById } from "./staff-access.ts";

/*
 * The MCP endpoint's side of OAuth (docs/mcp.md). Kept free of `cloudflare:workers` so tests in
 * Node can drive it; `auth.ts` supplies the Worker's values.
 */

/** A Better Auth instance with the OAuth provider and JWT plugins (`authOptions` with a `baseURL`). */
export interface TokenIssuer {
  readonly options: BetterAuthOptions;
  readonly $context: Promise<{ readonly baseURL: string }>;
}

/** The deploy's settings the bearer path needs. */
export interface BearerConfig {
  readonly resource: string;
  /** `ADMIN_EMAILS`. */
  readonly admins: ReadonlyArray<string>;
}

export type BearerAuth =
  | {
      readonly ok: true;
      readonly user: SessionUser;
      readonly scopes: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly response: Response };

export const protectedResourceMetadataUrl = (resource: string): string => {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname.replace(/\/$/, "")}`;
};

/**
 * A 401 that sends the client to sign in (RFC 6750 §3, RFC 9728 §5.1). With `invalidToken` the
 * client throws its token away rather than retrying.
 */
export const bearerChallenge = (
  resource: string,
  invalidToken?: { readonly description: string },
): Response => {
  const params = [
    invalidToken && `error="invalid_token"`,
    invalidToken && `error_description="${invalidToken.description.replace(/["\\]/g, "'")}"`,
    `resource_metadata="${protectedResourceMetadataUrl(resource)}"`,
  ].filter(Boolean);
  return Response.json(
    invalidToken
      ? { error: "invalid_token", error_description: invalidToken.description }
      : { error: "unauthorized", error_description: "Sign in to RL One to use this." },
    {
      status: 401,
      headers: {
        "WWW-Authenticate": `Bearer ${params.join(", ")}`,
        "Access-Control-Expose-Headers": "WWW-Authenticate",
      },
    },
  );
};

/** Whether the request carries credentials at all (`Authorization: Bearer …` or DPoP). */
export const hasAccessToken = (request: Request): boolean =>
  /^(bearer|dpop)\s+\S/i.test(request.headers.get("authorization") ?? "");

/**
 * The member of staff an OAuth access token was issued to, with what they may do now.
 *
 * The token must be a JWT signed with this deploy's keys (read in-process: a Worker can't fetch its
 * own hostname), not expired, typed `at+jwt`, and issued for `config.resource`. Its subject is
 * looked up afresh (`staffById`), so a role change or a disable takes effect on the next call; a
 * pending, disabled or out-of-hours user is answered with no permissions, as on `/rpc`, and so is
 * somebody from outside the company, who has their one page and no Claude. An admin's preview role
 * is never read here.
 *
 * Anything else is a 401. Errors that aren't about the token (the database is down) are thrown.
 */
export const staffUserFromAccessToken = async (
  auth: TokenIssuer,
  pool: Pool,
  request: Request,
  config: BearerConfig,
): Promise<BearerAuth> => {
  const refused = (token?: { readonly description: string }): BearerAuth => ({
    ok: false,
    response: bearerChallenge(config.resource, token),
  });
  if (!hasAccessToken(request)) return refused();
  let subject: string | undefined;
  let scopes: ReadonlyArray<string> = [];
  try {
    const payload = await oauthProviderResourceClient(auth)
      .getActions()
      .verifyAccessTokenRequest(request, {
        verifyOptions: { audience: config.resource, typ: "at+jwt" },
      });
    subject = payload.sub;
    scopes = typeof payload.scope === "string" ? payload.scope.split(" ").filter(Boolean) : [];
  } catch (error) {
    if (isAPIError(error) && (error.statusCode === 401 || error.statusCode === 403)) {
      const body = error.body as { error_description?: unknown; message?: unknown } | undefined;
      const description =
        typeof body?.error_description === "string"
          ? body.error_description
          : typeof body?.message === "string"
            ? body.message
            : "The access token is not valid.";
      return refused({ description });
    }
    throw error;
  }
  if (!subject) return refused({ description: "The token names no user." });
  const user = await staffById(pool, subject, config.admins);
  if (!user) return refused({ description: "The user no longer exists." });
  return {
    ok: true,
    user: isOutsideOnly(user.permissions) ? { ...user, permissions: [] } : user,
    scopes,
  };
};

/**
 * The MCP endpoint's protected-resource metadata (RFC 9728), naming Better Auth as its
 * authorization server.
 */
export const protectedResourceMetadata = async (
  auth: TokenIssuer,
  resource: string,
): Promise<Record<string, unknown>> => {
  const { dpop_signing_alg_values_supported: _dpop, ...metadata } =
    await oauthProviderResourceClient(auth)
      .getActions()
      .getProtectedResourceMetadata({
        resource,
        scopes_supported: [...MCP_SCOPES],
        bearer_methods_supported: ["header"],
        resource_name: "RL One",
      });
  return metadata;
};

/** CORS for discovery documents: browser-based MCP clients read them from other origins. */
export const DISCOVERY_CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "*",
} as const;

/**
 * The authorization-server metadata (RFC 8414), from Better Auth's own answer, for any of the paths
 * clients look for it at.
 */
export const authorizationServerMetadata = async (
  auth: TokenIssuer & { readonly handler: (request: Request) => Promise<Response> },
  request: Request,
): Promise<Response> => {
  const { baseURL } = await auth.$context;
  const answer = await auth.handler(
    new Request(`${baseURL}/.well-known/oauth-authorization-server`, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: { accept: "application/json" },
    }),
  );
  const headers = new Headers(answer.headers);
  for (const [name, value] of Object.entries(DISCOVERY_CORS_HEADERS)) headers.set(name, value);
  return new Response(answer.body, { status: answer.status, headers });
};
