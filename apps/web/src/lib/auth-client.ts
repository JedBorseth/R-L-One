import { createAuthClient } from "better-auth/react";

/** Better Auth's browser client, on the same origin at `/api/auth`. */
export const authClient = createAuthClient();
