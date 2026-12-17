/**
 * Web Push without a library, on Web Crypto only, so it runs the same on the Worker and in
 * Node: the message is encrypted for the browser (RFC 8291, `aes128gcm` from RFC 8188), and
 * the request is signed with RL One's VAPID key (RFC 8292).
 */

/** RL One's VAPID key pair: the public key as browsers take it, and the private key. */
export interface VapidKeys {
  /** The uncompressed P-256 point, base64url (65 bytes). */
  readonly publicKey: string;
  readonly privateJwk: JsonWebKey;
}

/** A browser's subscription, as `PushSubscription.toJSON()` gives it. */
export interface PushTarget {
  readonly endpoint: string;
  /** The browser's public key, base64url. */
  readonly p256dh: string;
  /** The browser's auth secret, base64url. */
  readonly auth: string;
}

/** A push request, ready for `fetch`. */
export interface PushRequest {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array<ArrayBuffer>;
}

/**
 * Who sends the pushes, as push services ask (RFC 8292 §2.1): where to find RL Packaging if
 * RL One's pushes cause trouble.
 */
export const VAPID_SUBJECT = "https://rlpackaging.ca";

/** How long a push service keeps a message for a device that is off: a day. */
const TTL_SECONDS = 24 * 60 * 60;
/** The record size the header announces: the whole message fits in one record. */
const RECORD_SIZE = 4096;

const encoder = new TextEncoder();

export const base64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const fromBase64url = (text: string): Uint8Array<ArrayBuffer> => {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const concat = (...parts: ReadonlyArray<Uint8Array>): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** HKDF-SHA-256: `length` bytes from `ikm`, `salt` and `info`. */
const hkdf = async (
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
};

/** A new VAPID key pair. */
export const generateVapidKeys = async (): Promise<VapidKeys> => {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const publicRaw = new Uint8Array(
    (await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer,
  );
  const privateJwk = (await crypto.subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey;
  return { publicKey: base64url(publicRaw), privateJwk };
};

/** The `Authorization` header for a push to `endpoint`: a JWT signed with the VAPID key. */
export const vapidAuthorization = async (
  endpoint: string,
  keys: VapidKeys,
  now: Date = new Date(),
): Promise<string> => {
  const audience = new URL(endpoint).origin;
  const header = base64url(encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = base64url(
    encoder.encode(
      JSON.stringify({
        aud: audience,
        // At most a day ahead (RFC 8292 §2); 12 hours leaves room for a slow clock.
        exp: Math.floor(now.getTime() / 1000) + 12 * 60 * 60,
        sub: VAPID_SUBJECT,
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "jwk",
    keys.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  // Web Crypto signs ECDSA as r‖s, the form JWS (ES256) wants.
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, encoder.encode(unsigned)),
  );
  return `vapid t=${unsigned}.${base64url(signature)}, k=${keys.publicKey}`;
};

/**
 * Encrypts `payload` for one browser (RFC 8291): a fresh key pair and salt for each message,
 * the browser's key and auth secret mixed in, and the result in one `aes128gcm` record.
 */
export const encryptPayload = async (
  target: PushTarget,
  payload: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> => {
  const browserKey = fromBase64url(target.p256dh);
  const authSecret = fromBase64url(target.auth);
  const browserPublic = await crypto.subtle.importKey(
    "raw",
    browserKey,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const local = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const localPublic = new Uint8Array(
    (await crypto.subtle.exportKey("raw", local.publicKey)) as ArrayBuffer,
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      // Workers' types spell it `$public`; the runtime and the standard say `public`.
      { name: "ECDH", public: browserPublic } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      local.privateKey,
      256,
    ),
  );

  // RFC 8291 §3.4: the input keying material, from the shared secret and the auth secret.
  const keyInfo = concat(encoder.encode("WebPush: info\0"), browserKey, localPublic);
  const ikm = await hkdf(authSecret, shared, keyInfo, 32);

  // RFC 8188 §2.2-2.3: the content key and nonce, from a random salt.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, encoder.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode("Content-Encoding: nonce\0"), 12);

  // One record, the last: the payload and the delimiter 0x02, no padding.
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      key,
      concat(payload, new Uint8Array([2])),
    ),
  );

  const header = new Uint8Array(16 + 4 + 1 + localPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = localPublic.length;
  header.set(localPublic, 21);
  return concat(header, cipher);
};

/** The request that delivers `message` (JSON) to one browser. */
export const pushRequest = async (
  target: PushTarget,
  message: unknown,
  keys: VapidKeys,
  now: Date = new Date(),
): Promise<PushRequest> => ({
  url: target.endpoint,
  headers: {
    Authorization: await vapidAuthorization(target.endpoint, keys, now),
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(TTL_SECONDS),
    Urgency: "normal",
  },
  body: await encryptPayload(target, encoder.encode(JSON.stringify(message))),
});
