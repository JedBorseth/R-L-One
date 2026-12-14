import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { microsoftConfig, type SessionUser, sessionUserFor } from "./auth.ts";

export type { SessionUser } from "./auth.ts";

/** The signed-in user, or `null`. Route guards call this on every navigation. */
export const getSessionUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => sessionUserFor(getRequestHeaders()),
);

/** Which sign-in buttons the sign-in page shows. */
export const getSignInOptions = createServerFn({ method: "GET" }).handler(async () => ({
  microsoft: microsoftConfig() !== undefined,
  devSignIn: env.AUTH_DEV_SIGN_IN === "true",
}));
