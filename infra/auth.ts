import * as Alchemy from "alchemy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/** Only the website signs sessions; this value is meaningless outside `alchemy dev`. */
const DEV_AUTH_SECRET = "rl-one-local-dev-auth-secret-not-for-deploys";

/** The user the dev sign-in button signs in as (apps/web/src/routes/api/test/sign-in.ts). */
const DEV_ADMIN_EMAIL = "zz-dev@rlpackaging.ca";

/** Drops unset entries: a Worker binding can't be `undefined`. */
const defined = <T extends Record<string, unknown>>(entries: T) =>
  Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== undefined)) as {
    [K in keyof T]?: Exclude<T[K], undefined>;
  };

const optionalString = (name: string) =>
  Config.option(Config.String(name)).pipe(Effect.map(Option.getOrUndefined));
const optionalSecret = (name: string) =>
  Config.option(Config.Redacted(name)).pipe(Effect.map(Option.getOrUndefined));

/**
 * The website's auth settings, read when Alchemy plans a deploy (from the
 * environment the deploy runs in: GitHub Actions secrets and variables in CI).
 *
 * | Name | Where | Notes |
 * | --- | --- | --- |
 * | `BETTER_AUTH_SECRET` | secret, every deployed stage | signs sessions; required |
 * | `MICROSOFT_CLIENT_ID`, `MICROSOFT_TENANT_ID` | variables | the Entra app (not secret) |
 * | `MICROSOFT_CLIENT_SECRET` | secret | Microsoft sign-in is off until all three are set |
 * | `TEST_SIGN_IN_SECRET` | secret, staging only | lets the deployed browser tests sign in |
 * | `ADMIN_EMAILS` | variable, every deployed stage | comma-separated staff emails that are always admins |
 *
 * `alchemy dev` (local dev, CI browser tests) needs none of them: it uses a fixed
 * secret, turns on the dev sign-in and makes the dev sign-in user an admin. Microsoft values are still read, so a
 * local `.env` can try the real sign-in on localhost.
 */
export const AuthEnv = Effect.gen(function* () {
  const context = yield* Effect.serviceOption(Alchemy.AlchemyContext);
  const dev = Option.isSome(context) && context.value.dev;
  const { stage } = yield* Alchemy.Stack;
  // Never a test sign-in on production, even if the secret leaks into its environment.
  const testSignIn = !dev && stage !== "prod";

  return {
    BETTER_AUTH_SECRET: dev
      ? Redacted.make(DEV_AUTH_SECRET)
      : yield* Config.Redacted("BETTER_AUTH_SECRET"),
    AUTH_DEV_SIGN_IN: dev ? "true" : "false",
    // Always admins, so a deploy can never be left with nobody to hand out roles.
    ADMIN_EMAILS: [dev ? DEV_ADMIN_EMAIL : undefined, yield* optionalString("ADMIN_EMAILS")]
      .filter((v) => v !== undefined && v !== "")
      .join(","),
    ...defined({
      MICROSOFT_CLIENT_ID: yield* optionalString("MICROSOFT_CLIENT_ID"),
      MICROSOFT_TENANT_ID: yield* optionalString("MICROSOFT_TENANT_ID"),
      MICROSOFT_CLIENT_SECRET: yield* optionalSecret("MICROSOFT_CLIENT_SECRET"),
      TEST_SIGN_IN_SECRET: testSignIn ? yield* optionalSecret("TEST_SIGN_IN_SECRET") : undefined,
    }),
  };
}).pipe(Effect.orDie);
