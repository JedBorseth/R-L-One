import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { type SessionUser as AuthSessionUser, microsoftConfig, sessionUserFor } from "./auth.ts";

export type SessionUser = AuthSessionUser & {
  /** Whether this is the staging deploy, which leaves out connecting Claude (docs/mcp.md). */
  readonly staging: boolean;
  /**
   * The PostHog project key when this deploy records usage (production only,
   * docs/analytics.md); absent elsewhere, and then the browser loads no analytics at all.
   */
  readonly analyticsKey?: string;
};

/** The signed-in user, or `null`. Route guards call this on every navigation. */
export const getSessionUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const user = await sessionUserFor(getRequestHeaders());
    return (
      user && {
        ...user,
        staging: env.STAGE === "staging",
        ...(env.POSTHOG_KEY && { analyticsKey: env.POSTHOG_KEY }),
      }
    );
  },
);

/** Which sign-in buttons the sign-in page shows. */
export const getSignInOptions = createServerFn({ method: "GET" }).handler(async () => ({
  microsoft: microsoftConfig() !== undefined,
  devSignIn: env.AUTH_DEV_SIGN_IN === "true",
}));
