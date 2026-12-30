import { BUSINESS_TIME_ZONE, EMAIL_LINK_DAYS } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { fileResponse } from "../attachments/routes.ts";
import { FileStorage, type KeptBytes, type StoredFile } from "../files/FileStorage.ts";
import { hashToken, isTokenShaped, newToken } from "../status-links/token.ts";

/**
 * Links in emails to files too big to attach (docs/email.md, "Too big to attach"): each opens
 * one file for `EMAIL_LINK_DAYS` days, without signing in. The token is the only key and only
 * its SHA-256 is kept, as for order-status links.
 */

/** A file an email links to, before the email has gone. */
export interface EmailLink {
  readonly token: string;
  readonly url: string;
  readonly fileName: string;
  readonly contentType: string;
  readonly kept: KeptBytes;
  /** Kept for this link alone, so storage lets it go once the link has run out. */
  readonly own: boolean;
}

/** A new link to a file at `site`, the address RL One is open at. */
export const newLink = (site: string) => {
  const token = newToken();
  return { token, url: `${site}/s/file/${token}` };
};

/** The last day a link made at `now` surely works, as the email says it: "January 29, 2027". */
export const linkWorksUntil = (now: Date): string =>
  new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TIME_ZONE, dateStyle: "long" }).format(
    new Date(now.getTime() + (EMAIL_LINK_DAYS - 1) * 86_400_000),
  );

/** Keeps the links of the email `emailSendId`, so they open. */
export const keepLinks = Effect.fn("EmailLinks.keep")(function* (
  sql: SqlClient.SqlClient,
  emailSendId: number,
  links: ReadonlyArray<EmailLink>,
) {
  const expires = sql`now() + ${`${EMAIL_LINK_DAYS} days`}::interval`;
  for (const link of links) {
    const { storage_key, content } = link.kept;
    yield* sql`
      INSERT INTO email_links (token_hash, email_send_id, file_name, content_type, storage_key,
                               content, expires_at)
      VALUES (${yield* hashToken(link.token)}, ${emailSendId}, ${link.fileName},
              ${link.contentType}, ${storage_key}, ${content}, ${expires})
    `.pipe(Effect.orDie);
    if (link.own && storage_key !== null) {
      yield* sql`
        INSERT INTO file_purges (storage_key, purge_after) VALUES (${storage_key}, ${expires})
      `.pipe(Effect.orDie);
    }
  }
});

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      fileName: Schema.String,
      contentType: Schema.String,
      storageKey: Schema.NullOr(Schema.String),
      content: Schema.NullOr(Schema.Uint8Array),
    }),
  ),
);

export class EmailLinks extends Context.Service<
  EmailLinks,
  {
    /** The file `token` opens; undefined for any that opens nothing, whatever the reason. */
    readonly open: (
      token: string,
    ) => Effect.Effect<
      | { readonly fileName: string; readonly contentType: string; readonly content: StoredFile }
      | undefined
    >;
  }
>()("rl-one/mail/EmailLinks") {
  static readonly layer = Layer.effect(
    EmailLinks,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const open = Effect.fn("EmailLinks.open")(function* (token: string) {
        if (!isTokenShaped(token)) return undefined;
        const [row] = yield* sql`
          SELECT file_name AS "fileName", content_type AS "contentType",
                 storage_key AS "storageKey", content
          FROM email_links WHERE token_hash = ${yield* hashToken(token)} AND expires_at > now()
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        if (row === undefined) return undefined;
        const { fileName, contentType, storageKey, content: bytes } = row;
        if (bytes !== null) {
          const body = new Blob([new Uint8Array(bytes)]).stream();
          return { fileName, contentType, content: { size: bytes.byteLength, body } };
        }
        const storage = yield* Effect.serviceOption(FileStorage);
        if (storage._tag === "None" || storageKey === null) return undefined;
        const content = yield* storage.value.get(storageKey);
        return content && { fileName, contentType, content };
      });
      return EmailLinks.of({ open });
    }),
  );
}

/**
 * Where the backend answers for a link's file: `GET /emailed-files/<token>`. Only the website's
 * `/s/file/<token>` calls it; nothing a browser asks for is passed on to this path.
 */
const EMAILED_FILES_PATH = "/emailed-files/";

export const isEmailedFileRoute = (url: URL): boolean =>
  url.pathname.startsWith(EMAILED_FILES_PATH);

export const emailedFileRoute = Effect.fn("EmailLinks.route")(function* (
  request: HttpServerRequest.HttpServerRequest,
  url: URL,
) {
  const links = yield* EmailLinks;
  const file =
    request.method === "GET"
      ? yield* links.open(url.pathname.slice(EMAILED_FILES_PATH.length))
      : undefined;
  return file === undefined
    ? HttpServerResponse.text("Not found", { status: 404 })
    : fileResponse(file, file.content, { save: false, cacheControl: "private, no-store" });
});
