import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

/**
 * Encrypts QuickBooks tokens for the database (AES-GCM), with a key derived (HKDF) from the
 * Intuit app's client secret. The secret lives only in the worker's environment, so a copy of
 * the database can't reach the books. New keys mean connecting again, which new keys need
 * anyway. Web Crypto, so the same code runs on Workers and in Node tests.
 */
const VERSION = "v1";
const SALT = new TextEncoder().encode("rl-one/quickbooks/tokens");

const keys = new Map<string, Promise<CryptoKey>>();

const keyFor = (secret: Redacted.Redacted<string>): Promise<CryptoKey> => {
  const raw = Redacted.value(secret);
  let key = keys.get(raw);
  if (key === undefined) {
    key = crypto.subtle
      .importKey("raw", new TextEncoder().encode(raw), "HKDF", false, ["deriveKey"])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: SALT, info: new Uint8Array() },
          base,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
    keys.set(raw, key);
  }
  return key;
};

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** `v1.<iv>.<ciphertext>`, both base64. */
export const encryptToken = (secret: Redacted.Redacted<string>, token: string) =>
  Effect.promise(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      await keyFor(secret),
      new TextEncoder().encode(token),
    );
    return `${VERSION}.${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
  });

/** The token, or null when it was sealed with other keys (or is not one of ours). */
export const decryptToken = (secret: Redacted.Redacted<string>, sealed: string) =>
  Effect.promise(async () => {
    const [version, iv, data] = sealed.split(".");
    if (version !== VERSION || iv === undefined || data === undefined) return null;
    try {
      const opened = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: fromBase64(iv) },
        await keyFor(secret),
        fromBase64(data),
      );
      return new TextDecoder().decode(opened);
    } catch {
      return null;
    }
  });
