import type { SessionUser } from "@/server/session";
import { mayHoldWork } from "./unsaved-work";

/**
 * Browser-only cache of the signed-in user for the current page session.
 *
 * The `/_staff` layout route checks the session on the server during SSR and
 * hydrates the verified user into this cache once in the browser. Subsequent
 * client-side navigations read it synchronously so clicking links or changing
 * filters never stalls on a server roundtrip. Every `/rpc` call still validates
 * the session cookie on the server; if an RPC fails with `Unauthorized`,
 * {@link handleUnauthorizedSession} clears this cache and has the person sign in again: over the
 * page when it may hold typed work, or by going to `/sign-in`.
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
  const waiting = signedOut;
  if (waiting === undefined) return;
  signedOut = undefined;
  tellSignedOut();
  waiting.signedIn();
}

export function clearCachedSessionUser(): void {
  if (!isBrowser()) return;
  cachedUser = undefined;
}

/** Where a sign-in in a window of its own ends, and how it tells the page that is waiting. */
export const SIGNED_IN_PAGE = "/signed-in";
export const SIGNED_IN_CHANNEL = "rl-one:signed-in";

/** The session ended with work on the page; whoever was signed in is asked to sign in over it. */
export interface SignedOut {
  /** A save is waiting for them: it is sent as soon as they are back. */
  readonly saving: boolean;
  readonly back: Promise<void>;
  readonly signedIn: () => void;
}

let signedOut: SignedOut | undefined;
/** `components/app/sign-in-again.tsx`, while a staff page is on screen. */
let asker: (() => void) | undefined;
const tellSignedOut = () => asker?.();

export const getSignedOut = (): SignedOut | undefined => signedOut;

/** Runs `listener` when somebody must sign in over the page, and when they have. */
export function onSignedOut(listener: () => void): () => void {
  asker = listener;
  return () => {
    if (asker !== listener) return;
    asker = undefined;
    signedOut = undefined;
  };
}

/**
 * Asks for a new sign-in over the page, leaving everything on it as it is. Resolves once the same
 * person is back; undefined when the page holds nothing to lose (or no staff page is on screen),
 * and then the sign-in page is the way. A save always has something to lose.
 */
export function askToSignInAgain(saving = false): Promise<void> | undefined {
  if (!isBrowser()) return undefined;
  cachedUser = undefined;
  if (redirecting || asker === undefined) return undefined;
  if (signedOut === undefined) {
    if (!saving && !mayHoldWork()) return undefined;
    let signedIn = () => {};
    const back = new Promise<void>((resolve) => {
      signedIn = resolve;
    });
    signedOut = { saving, back, signedIn };
    tellSignedOut();
  } else if (saving && !signedOut.saving) {
    signedOut = { ...signedOut, saving };
    tellSignedOut();
  }
  return signedOut.back;
}

/**
 * Called when a staff RPC returns `Unauthorized` in the browser (for example, a session that
 * expired or was revoked while the tab stayed open). Returns when to send the call again
 * ({@link askToSignInAgain}), or sends the browser to `/sign-in` once.
 */
export function handleUnauthorizedSession(saving = false): Promise<void> | undefined {
  if (!isBrowser()) return undefined;
  const back = askToSignInAgain(saving);
  if (back !== undefined) return back;
  if (redirecting || window.location.pathname === "/sign-in") return undefined;
  redirecting = true;
  const target = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  window.location.assign(`/sign-in?redirect=${encodeURIComponent(target)}`);
  return undefined;
}

/** Somebody pressed Sign out: calls still under way end quietly, on the way to the sign-in page. */
export function signingOut(): void {
  if (!isBrowser()) return;
  cachedUser = undefined;
  redirecting = true;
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
