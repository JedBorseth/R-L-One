import { env, waitUntil } from "cloudflare:workers";
import { isStaffEmail } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { Pool } from "pg";
import { authOptions } from "@/server/auth-options";

/** The user tests and local dev sign in as when no email is given. */
const DEFAULT_EMAIL = "zz-dev@rlpackaging.ca";

/** Constant-time comparison, so the secret can't be guessed byte by byte. */
const sameSecret = (a: string, b: string) => {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
};

/**
 * Who may use the test sign-in:
 * - `alchemy dev` (local dev and the CI browser tests) sets AUTH_DEV_SIGN_IN;
 * - staging sets TEST_SIGN_IN_SECRET, and the deployed browser tests send it;
 * - production sets neither, so this route answers 404 there.
 */
const allowed = (request: Request) => {
  if (env.AUTH_DEV_SIGN_IN === "true") return true;
  const secret = env.TEST_SIGN_IN_SECRET;
  const given = request.headers.get("x-test-sign-in-secret");
  return Boolean(secret && given && sameSecret(secret, given));
};

/**
 * Signs in as a staff user without Microsoft, for browser tests and local dev.
 * POST `{ "email"?: string }`; the user is created on first use. Answers with
 * the session cookie set.
 */
export const Route = createFileRoute("/api/test/sign-in")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!allowed(request)) return new Response("Not found", { status: 404 });

        const body = (await request.json().catch(() => ({}))) as { email?: unknown };
        const email =
          typeof body.email === "string" ? body.email.trim().toLowerCase() : DEFAULT_EMAIL;
        if (!isStaffEmail(email)) return new Response("Staff emails only", { status: 403 });

        const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 2 });
        try {
          const auth = betterAuth({
            ...authOptions({
              pool,
              secret: env.BETTER_AUTH_SECRET,
              baseURL: env.BETTER_AUTH_URL || undefined,
              microsoft: undefined,
            }),
            plugins: [testUtils()],
          });
          const ctx = await auth.$context;
          const existing = await ctx.internalAdapter.findUserByEmail(email);
          const user =
            existing?.user ??
            (await ctx.test.saveUser(
              ctx.test.createUser({
                email,
                name: email.split("@")[0] ?? email,
                emailVerified: true,
              }),
            ));
          const { cookies } = await ctx.test.login({ userId: user.id });

          const headers = new Headers({ "content-type": "application/json" });
          for (const c of cookies) {
            const parts = [
              `${c.name}=${c.value}`,
              `Path=${c.path || "/"}`,
              "HttpOnly",
              "SameSite=Lax",
            ];
            if (new URL(request.url).protocol === "https:") parts.push("Secure");
            headers.append("set-cookie", parts.join("; "));
          }
          return new Response(JSON.stringify({ id: user.id, email: user.email }), { headers });
        } finally {
          waitUntil(pool.end().catch(() => undefined));
        }
      },
    },
  },
});
