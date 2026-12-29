import type { SessionUser } from "@/server/session";

/**
 * Browser-only cache of the signed-in user for the current page session.
 *
 * The `/_staff` layout route checks the session on the server during SSR and
 * hydrates the verified user into this cache once in the browser. Subsequent
 * client-side navigations read it synchronously so clicking links or changing
 * filters never stalls on a server roundtrip. Every `/rpc` call still validates
 * the session cookie on the server; if an RPC fails with `Unauthorized`,
 * {@link handleUnauthorizedSession} clears this cache and sends the browser
 * back to `/sign-in`.
 *
 * All functions are safe no-ops on the server so Workers never share state
 * across requests.
 */
let cachedUser: SessionUser | undefined;
let redirecting = false;

const isBrowser = () => typeof window !== "undefined";

export function getCachedSessionUser(): SessionUser | undefined {
  return isBrowser() ? cachedUser : undefined;
}

export function setCachedSessionUser(user: SessionUser): void {
  if (!isBrowser()) return;
  cachedUser = user;
  redirecting = false;
}

export function clearCachedSessionUser(): void {
  if (!isBrowser()) return;
  cachedUser = undefined;
}

/**
 * Called when a staff RPC returns `Unauthorized` in the browser (for example,
 * a session that expired or was revoked while the tab stayed open). Clears the
 * cached user and sends the browser to `/sign-in` once.
 */
export function handleUnauthorizedSession(): void {
  if (!isBrowser()) return;
  cachedUser = undefined;
  if (redirecting || window.location.pathname === "/sign-in") return;
  redirecting = true;
  const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.assign(`/sign-in?redirect=${encodeURIComponent(target)}`);
}

let refused: (() => void) | undefined;
let refusedAt = 0;
/** A page may ask for something the user never had: their access is read again this often. */
const REFUSED_EVERY_MS = 10_000;

/** Runs `listener` when the server refuses a call the user's access said they could make. */
export function onAccessRefused(listener: () => void): () => void {
  refused = listener;
  return () => {
    if (refused === listener) refused = undefined;
  };
}

/**
 * Called when a staff RPC returns `Forbidden`: the user's roles may have changed since the
 * page loaded, so their access is read again at once, and by the next navigation.
 */
export function handleForbidden(): void {
  if (!isBrowser()) return;
  cachedUser = undefined;
  if (Date.now() - refusedAt < REFUSED_EVERY_MS) return;
  refusedAt = Date.now();
  refused?.();
}
