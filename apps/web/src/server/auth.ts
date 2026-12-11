import { env } from "cloudflare:workers";
import { betterAuth } from "better-auth";
import { Pool } from "pg";
import { authOptions, type MicrosoftConfig } from "./auth-options.ts";

/**
 * Microsoft sign-in is on when all three Entra values are set. Until then (and
 * in local dev without a `.env`) the sign-in page says it isn't configured.
 */
export const microsoftConfig = (): MicrosoftConfig | undefined =>
  env.MICROSOFT_CLIENT_ID && env.MICROSOFT_TENANT_ID && env.MICROSOFT_CLIENT_SECRET
    ? {
        clientId: env.MICROSOFT_CLIENT_ID,
        tenantId: env.MICROSOFT_TENANT_ID,
        clientSecret: env.MICROSOFT_CLIENT_SECRET,
      }
    : undefined;

/**
 * A Better Auth instance for one request. Workers can't share sockets between
 * requests, so each request gets its own small pool on the Hyperdrive binding
 * (Hyperdrive does the real pooling).
 */
export const getAuth = () =>
  betterAuth(
    authOptions({
      pool: new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 2 }),
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL || undefined,
      microsoft: microsoftConfig(),
    }),
  );

export type Auth = ReturnType<typeof getAuth>;
