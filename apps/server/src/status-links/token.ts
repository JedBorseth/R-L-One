import * as Effect from "effect/Effect";
import { base64url } from "../shared/base64.ts";

/**
 * 32 random bytes as 43 base64url characters. The database keeps only the SHA-256. Web Crypto is
 * the same on Workers and Node.
 */

const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** How many leading characters staff see, to tell links apart. */
export const TOKEN_HINT_LENGTH = 6;

export const newToken = (): string =>
  base64url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));

/** True when `token` could be one of ours; anything else is refused before any lookup. */
export const isTokenShaped = (token: string): boolean => TOKEN_PATTERN.test(token);

export const hashToken = (token: string): Effect.Effect<string> =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""),
    ),
  );
