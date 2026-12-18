/**
 * Where to send a request that reached the site at its `workers.dev` address when the site
 * has its own domain (`infra/domains.ts`), or `undefined` to serve it where it is.
 *
 * Sign-in, the Claude connector's OAuth and QuickBooks all work at one origin, the site's
 * `BETTER_AUTH_URL`, so an old bookmark or connector URL on `workers.dev` is moved there with
 * 308, which keeps the method and body. Only `workers.dev` addresses move: local dev and
 * the browser tests (`localhost`, `127.0.0.1`) are left alone whatever their URL says.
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
