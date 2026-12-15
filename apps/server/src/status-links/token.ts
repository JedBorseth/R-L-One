import * as Effect from "effect/Effect";

/**
 * Order-status link tokens: 32 bytes from the platform's CSPRNG, written as 43 base64url
 * characters (256 bits, so guessing is pointless). The database keeps only the SHA-256 of a
 * token, in hex. Web Crypto is the same on Workers and Node.
 */

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** How many leading characters staff see, to tell links apart. */
export const TOKEN_HINT_LENGTH = 6;

const base64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A fresh random token. */
export const newToken = (): string =>
  base64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));

/** True when `token` could be one of ours; anything else is refused before any lookup. */
export const isTokenShaped = (token: string): boolean => TOKEN_PATTERN.test(token);

/** The SHA-256 of `token`, lower-case hex: what `status_links.token_hash` holds. */
export const hashToken = (token: string): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""),
    ),
  );
