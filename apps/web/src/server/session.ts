import { env } from "cloudflare:workers";
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { getAuth, microsoftConfig } from "./auth.ts";

export interface SessionUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
}

/** The signed-in user, or `null`. Route guards call this on every navigation. */
export const getSessionUser = createServerFn({ method: "GET" }).handler(
  async (): Promise<SessionUser | null> => {
    const session = await getAuth().api.getSession({ headers: getRequestHeaders() });
    if (!session) return null;
    const { id, email, name } = session.user;
    return { id, email, name };
  },
);

/** Which sign-in buttons the sign-in page shows. */
export const getSignInOptions = createServerFn({ method: "GET" }).handler(async () => ({
  microsoft: microsoftConfig() !== undefined,
  devSignIn: env.AUTH_DEV_SIGN_IN === "true",
}));
