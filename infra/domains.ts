import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

/**
 * The website's own address on each deployed stage. Both zones live in RL Packaging's
 * Cloudflare account (their nameservers point there from GoDaddy), so Alchemy attaches each
 * hostname to the Worker as a Cloudflare custom domain, with its DNS record and certificate.
 *
 * With a domain the Worker's URL (`Cloudflare.Workers.URL`, so `BETTER_AUTH_URL`) is that
 * domain. The `workers.dev` address still answers, but only to send browsers here
 * (`apps/web/src/start.ts`), so sign-in, QuickBooks and the Claude connector see one origin.
 *
 * Other stages (local dev, pull-request previews) keep their `workers.dev` address.
 * `rlp.sheetplant.com` only redirects to production.
 */
const DOMAINS: Record<string, { name: string; redirects?: string[] }> = {
  prod: { name: "rl-one.com", redirects: ["www.rl-one.com", "rlp.sheetplant.com"] },
  staging: { name: "staging.rl-one.com" },
};

/** The `domain` prop for the stage's website, or nothing. */
export const WebsiteDomain = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  const domain = DOMAINS[stage];
  return domain ? { domain } : {};
});
