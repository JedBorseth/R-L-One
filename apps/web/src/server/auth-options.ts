import { isStaffEmail, STAFF_EMAIL_DOMAIN } from "@rl-one/domain";
import { APIError, type BetterAuthOptions } from "better-auth";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import type { Pool } from "pg";

export interface MicrosoftConfig {
  readonly clientId: string;
  readonly tenantId: string;
  readonly clientSecret: string;
}

export interface AuthConfig {
  readonly pool: Pool;
  /** Signs session cookies and encrypts stored OAuth tokens. */
  readonly secret: string;
  /** The site's public URL; inferred from the request when unset (local dev). */
  readonly baseURL: string | undefined;
  readonly microsoft: MicrosoftConfig | undefined;
}

const disabledAccount = () =>
  new APIError("FORBIDDEN", {
    message: "Your RL One account is disabled. Ask an admin to turn it back on.",
  });

const notStaff = () =>
  new APIError("FORBIDDEN", { message: `Only @${STAFF_EMAIL_DOMAIN} accounts can sign in.` });

/**
 * Better Auth's options. Staff sign in with Microsoft 365 only, locked three ways:
 * the Entra app is single-tenant, `tenantId` makes Better Auth accept tokens from
 * that tenant only, and the user hook refuses any address outside
 * @rlpackaging.ca. There are no passwords and no other providers. A user an admin
 * has disabled can't start a session.
 *
 * Tables are `auth_*` with snake_case columns, created by the
 * `*_auth.sql` migration in `apps/server/migrations`.
 */
export const authOptions = ({
  pool,
  secret,
  baseURL,
  microsoft,
}: AuthConfig): BetterAuthOptions => ({
  database: pool,
  secret,
  baseURL,
  socialProviders: microsoft
    ? { microsoft: { ...microsoft, prompt: "select_account", disableProfilePhoto: true } }
    : {},
  account: {
    encryptOAuthTokens: true,
    accountLinking: { enabled: false },
    modelName: "auth_account",
    fields: {
      accountId: "account_id",
      providerId: "provider_id",
      userId: "user_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  session: {
    // Leavers lose access when IT disables them in Microsoft 365; an open
    // session lasts at most a week, renewed daily while in use.
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    // Saves a database read on every request; a revoked session can live up to 5 minutes.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
    modelName: "auth_session",
    fields: {
      expiresAt: "expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
      ipAddress: "ip_address",
      userAgent: "user_agent",
      userId: "user_id",
    },
  },
  user: {
    modelName: "auth_user",
    fields: {
      emailVerified: "email_verified",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  verification: {
    modelName: "auth_verification",
    fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  },
  databaseHooks: {
    session: {
      create: {
        // An admin disabled them on Setup > Users (staff_disabled): no new sessions.
        before: async (session) => {
          const { rows } = await pool.query("SELECT 1 FROM staff_disabled WHERE user_id = $1", [
            session.userId,
          ]);
          if (rows.length > 0) throw disabledAccount();
          return { data: session };
        },
      },
    },
    user: {
      create: {
        before: async (user) => {
          if (!isStaffEmail(user.email)) throw notStaff();
          return { data: { ...user, email: user.email.trim().toLowerCase() } };
        },
      },
      update: {
        before: async (user) => {
          if (user.email !== undefined && !isStaffEmail(user.email)) throw notStaff();
          return { data: user };
        },
      },
    },
  },
  advanced: {
    database: {
      generateId: () => crypto.randomUUID(),
      // Better Auth otherwise introspects the database the first time each instance is
      // used, and the website builds one per request, so every request paid for it.
      // `apps/web/test/auth-schema.test.ts` checks the schema in CI instead.
      validateSchema: false,
    },
  },
  // Last, so it can set the cookies of every other endpoint.
  plugins: [tanstackStartCookies()],
});
