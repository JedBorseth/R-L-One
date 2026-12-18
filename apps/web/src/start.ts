import { env } from "cloudflare:workers";
import { createMiddleware, createStart } from "@tanstack/react-start";
import { canonicalRedirect } from "./server/canonical-host.ts";

/** Moves requests from the `workers.dev` address to the site's own domain (`canonical-host.ts`). */
const canonicalHost = createMiddleware({ type: "request" }).server(({ request, next }) => {
  const location = canonicalRedirect(request.url, env.BETTER_AUTH_URL);
  return location ? Response.redirect(location, 308) : next();
});

export const startInstance = createStart(() => ({ requestMiddleware: [canonicalHost] }));
