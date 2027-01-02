/**
 * Where to send a request that reached the site at `workers.dev` when it has its own domain
 * (`infra/domains.ts`), or `undefined` to serve it where it is.
 *
 * Sign-in, the Claude connector's OAuth and QuickBooks all work at one origin, `BETTER_AUTH_URL`,
 * so an old bookmark or connector URL is moved there with 308, which keeps the method and body.
 * Local dev and the browser tests are left alone.
 */
export const canonicalRedirect = (
  requestUrl: string,
  siteUrl: string | undefined,
): string | undefined => {
  if (!siteUrl) return undefined;
  const from = new URL(requestUrl);
  const site = new URL(siteUrl);
  if (!from.hostname.endsWith(".workers.dev") || from.host === site.host) return undefined;
  return new URL(`${from.pathname}${from.search}`, site.origin).href;
};
