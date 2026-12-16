/**
 * The query Better Auth's OAuth server signs when it sends someone to `/oauth/sign-in` or
 * `/oauth/consent` (`@better-auth/oauth-provider`, `signParams`): the authorize request's
 * own parameters plus these, which only make sense with the signature.
 */
const SIGNATURE_PARAMS = ["sig", "exp", "ba_iat", "ba_param", "ba_pl"] as const;

/** Better Auth's OAuth authorize endpoint. */
const AUTHORIZE_PATH = "/api/auth/oauth2/authorize";

/**
 * The authorize request a signed query was made from, as a same-site path, ready to start
 * again: without the signature, and without `login` in `prompt` (that would send a signed-in
 * user straight back to sign in). `undefined` when there is no `client_id` to authorize.
 */
export const authorizePathFor = (query: string): string | undefined => {
  const params = new URLSearchParams(query);
  if (!params.get("client_id")) return undefined;
  for (const name of SIGNATURE_PARAMS) params.delete(name);
  const prompt = params
    .get("prompt")
    ?.split(" ")
    .filter((p) => p !== "" && p !== "login");
  if (prompt !== undefined) {
    if (prompt.length > 0) params.set("prompt", prompt.join(" "));
    else params.delete("prompt");
  }
  return `${AUTHORIZE_PATH}?${params.toString()}`;
};

/** The sign-in page, coming back to `path` once signed in. */
export const signInPathFor = (path: string | undefined): string =>
  path ? `/sign-in?redirect=${encodeURIComponent(path)}` : "/sign-in";
