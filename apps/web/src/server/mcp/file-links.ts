import {
  attachmentUploadUrl,
  attachmentUrl,
  CALLER_HEADER,
  STAFF_USER_HEADER,
  UploadAttachmentParams,
} from "@rl-one/domain";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Pool } from "pg";
import { lookUpStaffAccess, staffUserHeaderValue } from "../staff-access.ts";
import type { BackendFetch } from "./backend.ts";

/*
 * Short-lived addresses for one file (docs/mcp.md, "Files"). A tool call is text, so a file of
 * any size can't travel in one: Claude asks for a link and sends or fetches the bytes itself,
 * outside the conversation. Kept free of `cloudflare:workers` so tests in Node can drive it.
 */

/** Where the links are served (`routes/files/link.$token.ts`). */
export const FILE_LINK_PATH = "/files/link";

/** How long a link works. */
export const FILE_LINK_MINUTES = 15;

/** The one thing a link allows: adding this file to this record, or downloading this file. */
export const FileLinkClaims = Schema.Union([
  Schema.Struct({ upload: UploadAttachmentParams }),
  Schema.Struct({ download: Schema.Int }),
]);
export type FileLinkClaims = typeof FileLinkClaims.Type;

const Signed = Schema.Struct({
  /** Whose link it is: it does what their roles allow when it is used, not when it was made. */
  user: Schema.String,
  /** When it stops working, in milliseconds since 1970. */
  until: Schema.Int,
  claims: FileLinkClaims,
});
type Signed = typeof Signed.Type;

const SignedJson = Schema.fromJsonString(Signed);
const encodeSigned = Schema.encodeSync(SignedJson);
const decodeSigned = Schema.decodeUnknownOption(SignedJson);

const toBase64url = (bytes: Uint8Array): string => {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64url = (value: string): Uint8Array<ArrayBuffer> | undefined => {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return undefined;
  try {
    return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
      c.charCodeAt(0),
    );
  } catch {
    return undefined;
  }
};

const utf8 = new TextEncoder();

/**
 * The key links are signed with: derived from the site's auth secret, for this use only, so a
 * link's signature can never pass for a session's or the other way round.
 */
const linkKey = async (secret: string): Promise<CryptoKey> => {
  const root = await crypto.subtle.importKey("raw", utf8.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: utf8.encode("rl-one mcp file link v1"),
    },
    root,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
};

/** A token letting its holder do `claims` as `user` for `FILE_LINK_MINUTES`. */
export const signFileLink = async (
  secret: string,
  user: string,
  claims: FileLinkClaims,
  now = Date.now(),
): Promise<string> => {
  const payload = utf8.encode(
    encodeSigned({ user, until: now + FILE_LINK_MINUTES * 60_000, claims }),
  );
  const signature = await crypto.subtle.sign("HMAC", await linkKey(secret), payload);
  return `${toBase64url(payload)}.${toBase64url(new Uint8Array(signature))}`;
};

/** What `token` allows and whose it is, or undefined when it isn't ours or has run out. */
export const readFileLink = async (
  secret: string,
  token: string,
  now = Date.now(),
): Promise<Signed | undefined> => {
  const [payload, signature, ...rest] = token.split(".").map(fromBase64url);
  if (!payload || !signature || rest.length > 0) return undefined;
  if (!(await crypto.subtle.verify("HMAC", await linkKey(secret), signature, payload))) {
    return undefined;
  }
  const signed = Option.getOrUndefined(decodeSigned(new TextDecoder().decode(payload)));
  return signed !== undefined && signed.until > now ? signed : undefined;
};

/** Kept by no cache, out of search engines, and the address is sent to no other site. */
const PRIVATE = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};

const refuse = (status: number, message: string) =>
  Response.json({ error: message }, { status, headers: PRIVATE });

/**
 * Answers a file link: `POST` the bytes to an upload link, `GET` a download link. The person's
 * roles are looked up afresh, so a link made before they were disabled or lost a role does
 * nothing, and the backend checks the record's own permissions as for the screens. The file is
 * streamed, never held here.
 */
export const answerFileLink = async (
  request: Request,
  token: string,
  options: {
    readonly secret: string;
    readonly pool: Pool;
    readonly admins: ReadonlyArray<string>;
    readonly backend: BackendFetch;
  },
): Promise<Response> => {
  const signed = await readFileLink(options.secret, token);
  if (signed === undefined) {
    return refuse(404, "This file link has expired or is not valid. Ask Claude for a new one.");
  }
  const { claims } = signed;
  const method = "upload" in claims ? "POST" : "GET";
  if (request.method !== method) {
    return refuse(405, `Use ${method} with this link.`);
  }
  const { rows } = await options.pool.query<{ id: string; email: string; name: string }>(
    "SELECT id, email, name FROM auth_user WHERE id = $1",
    [signed.user],
  );
  const user = rows[0];
  if (user === undefined) return refuse(404, "This file link is not valid.");
  const access = await lookUpStaffAccess(options.pool, user, {
    previewRole: undefined,
    admins: options.admins,
  });
  const path =
    "upload" in claims
      ? attachmentUploadUrl(claims.upload)
      : attachmentUrl(claims.download, { download: true });
  // Nothing of the sender's own but the length: this request is the person's, by the token alone.
  const headers = new Headers({
    [STAFF_USER_HEADER]: staffUserHeaderValue({ ...user, ...access }),
    // Only a tool gives these links, so what they add shows in History as made through an AI.
    [CALLER_HEADER]: "claude",
  });
  const length = request.headers.get("content-length");
  if (length !== null) headers.set("content-length", length);
  const response = await options.backend(
    new Request(`https://backend.internal${path}`, {
      method,
      headers,
      ...(method === "POST" ? { body: request.body, duplex: "half" } : {}),
    } as RequestInit),
  );
  const answer = new Response(response.body, response);
  for (const [name, value] of Object.entries(PRIVATE)) answer.headers.set(name, value);
  return answer;
};
