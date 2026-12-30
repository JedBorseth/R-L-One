import { oauthProviderResourceClient } from "@better-auth/oauth-provider/resource-client";
import { isOutsideOnly } from "@rl-one/domain";
import { isAPIError } from "better-auth/api";
import type { BetterAuthOptions } from "better-auth/types";
import type { Pool } from "pg";
import { MCP_SCOPES } from "./auth-options.ts";
import { lookUpStaffAccess, type SessionUser } from "./staff-access.ts";

/*
 * The MCP endpoint's side of OAuth (docs/mcp.md): who an access token belongs to, and the
 * protected-resource metadata that tells a client where to get one. Kept free of
 * `cloudflare:workers` so tests in Node can drive it; `auth.ts` supplies the Worker's values.
 */

/** A Better Auth instance with the OAuth provider and JWT plugins (`authOptions` with a `baseURL`). */
export interface TokenIssuer {
  readonly options: BetterAuthOptions;
  readonly $context: Promise<{ readonly baseURL: string }>;
}

/** The deploy's settings the bearer path needs. */
export interface BearerConfig {
  /** The MCP endpoint's URL (`mcpResourceUrl`): the audience every token must name. */
  readonly resource: string;
  /** `ADMIN_EMAILS`. */
  readonly admins: ReadonlyArray<string>;
}

export type BearerAuth =
  | {
      readonly ok: true;
      readonly user: SessionUser;
      /** The scopes the person granted the connection (`WRITE_SCOPE` lets it change records). */
      readonly scopes: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly response: Response };

/** Where a client finds `resource`'s protected-resource metadata (RFC 9728 §3.1). */
export const protectedResourceMetadataUrl = (resource: string): string => {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname.replace(/\/$/, "")}`;
};

/**
 * A 401 that sends the client to sign in (RFC 6750 §3 and RFC 9728 §5.1). `invalidToken` is
 * for a request whose token was refused, so the client throws it away rather than retrying.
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
 * The token must be a JWT signed with this deploy's keys (read in-process: a Worker can't
 * fetch its own hostname), not expired, typed `at+jwt`, and issued for `config.resource`.
 * Its subject is looked up afresh, roles and all (`lookUpStaffAccess`), so a role change or
 * a disable takes effect on the next call; a pending, disabled or out-of-hours user is
 * answered with no permissions, as on `/rpc`. An admin's preview-role cookie is never read
 * here: Claude acts with the staff member's own roles. Somebody from outside the company has
 * their one page and no Claude, so they too are answered with no permissions.
 *
 * Anything else is a 401 challenge pointing at the protected-resource metadata. Errors that
 * aren't about the token (the database is down) are thrown.
 */
export const staffUserFromAccessToken = async (
  auth: TokenIssuer,
  pool: Pool,
  request: Request,
  config: BearerConfig,
): Promise<BearerAuth> => {
  if (!hasAccessToken(request)) {
    return { ok: false, response: bearerChallenge(config.resource) };
  }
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
      return { ok: false, response: bearerChallenge(config.resource, { description }) };
    }
    throw error;
  }
  if (!subject) {
    return {
      ok: false,
      response: bearerChallenge(config.resource, { description: "The token names no user." }),
    };
  }
  const { rows } = await pool.query<{ id: string; email: string; name: string }>(
    "SELECT id, email, name FROM auth_user WHERE id = $1",
    [subject],
  );
  const found = rows[0];
  if (!found) {
    return {
      ok: false,
      response: bearerChallenge(config.resource, { description: "The user no longer exists." }),
    };
  }
  const { id, email, name } = found;
  const access = await lookUpStaffAccess(
    pool,
    { id, email },
    {
      previewRole: undefined,
      admins: config.admins,
    },
  );
  return {
    ok: true,
    user: {
      id,
      email,
      name,
      ...access,
      ...(isOutsideOnly(access.permissions) ? { permissions: [] } : {}),
    },
    scopes,
  };
};

/**
 * The MCP endpoint's protected-resource metadata (RFC 9728), naming this deploy's Better Auth
 * as its authorization server.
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
 * The authorization-server metadata (RFC 8414) for any of the paths clients look for it at,
 * from Better Auth's own answer at `<issuer>/.well-known/oauth-authorization-server`, with CORS.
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
