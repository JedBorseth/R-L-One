import {
  CurrentUser,
  EmailOutcome,
  goesAsLink,
  type StaffUser,
  type ValidationFailed,
} from "@rl-one/domain";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { SqlError } from "effect/sql/SqlError";
import { forgetBytes, type KeptBytes, keepBytes } from "../files/FileStorage.ts";
import { afterCommit, holdAfterCommit } from "../shared/afterCommit.ts";
import { invalid } from "../shared/refusals.ts";
import { type EmailLink, keepLinks, linkWorksUntil, newLink } from "./EmailLinks.ts";
import { MAIL_FROM, type MailAttachment, Mailer, type MailResult } from "./Mailer.ts";

/**
 * What every email RL One sends shares (docs/email.md): checking what staff typed, who is copied
 * and replied to, sending a document so that it counts as sent only once it has gone, and the
 * `email_sends` row of each email and attempt.
 */

/** A plausible email address, or null: a typo in a contact's email is no address. */
export const emailAddressOf = (text: string | null): string | null => {
  const address = text?.trim() ?? "";
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) ? address : null;
};

const MAX_RECIPIENTS = 50;
const MAX_SUBJECT = 255;
const MAX_BODY = 100_000;

const refused = (message: string) => invalid(message);

/**
 * Who an email goes to as typed, trimmed and without repeats. An address that isn't an email
 * refuses; `names` lets a name through (a contact a quote was handed to).
 */
export const cleanRecipients = Effect.fn("cleanRecipients")(function* (
  raw: ReadonlyArray<string>,
  names = false,
) {
  const seen = new Set<string>();
  const recipients: Array<string> = [];
  for (const typed of raw) {
    const r = typed.trim();
    if (r === "" || seen.has(r.toLowerCase())) continue;
    if (emailAddressOf(r) === null && !(names && !r.includes("@"))) {
      return yield* refused(`Not an email address: ${r}`);
    }
    seen.add(r.toLowerCase());
    recipients.push(r);
  }
  return recipients;
});

/** What staff wrote, ready to send: `document` names it when nobody is addressed ("the PO"). */
export const checkedMessage = Effect.fn("checkedMessage")(function* (
  document: string,
  typed: {
    readonly recipients: ReadonlyArray<string>;
    readonly subject: string;
    readonly body: string;
  },
) {
  const recipients = yield* cleanRecipients(typed.recipients);
  const subject = typed.subject.replace(/\s+/g, " ").trim();
  const body = typed.body.trim();
  if (recipients.length === 0) return yield* refused(`Add who to email ${document} to`);
  if (recipients.length > MAX_RECIPIENTS) {
    return yield* refused(`An email goes to at most ${MAX_RECIPIENTS} addresses`);
  }
  if (subject === "") return yield* refused("Give the email a subject");
  if (subject.length > MAX_SUBJECT) {
    return yield* refused(`Keep the subject under ${MAX_SUBJECT} characters`);
  }
  if (body === "") return yield* refused("The email has no text");
  if (body.length > MAX_BODY) return yield* refused("The email is too long");
  return { recipients, subject, body };
});

/**
 * The address `user` is copied at and gets the replies to what they send: their own, from their
 * sign-in and never from a request. Null when it is no address, or orders@ itself.
 */
export const copyAddressOf = (user: StaffUser): string | null => {
  const address = emailAddressOf(user.email);
  return address?.toLowerCase() === MAIL_FROM ? null : address;
};

/** The copy and the replies `user` gets of what they send to `recipients`. */
export const senderCopy = (user: StaffUser, recipients: ReadonlyArray<string>) => {
  const replyTo = copyAddressOf(user);
  const addressed = recipients.some((r) => r.toLowerCase() === replyTo?.toLowerCase());
  return { cc: replyTo === null || addressed ? [] : [replyTo], replyTo };
};

/** Keeps the record of an email, or of an attempt that did not go out; its id. */
export const keepEmail = (
  sql: SqlClient.SqlClient,
  row: {
    readonly documentType: string;
    readonly documentId: number;
    /** The `quote_sends` row a quote's email recorded. */
    readonly sendId?: number | null;
    readonly automatic?: boolean;
    readonly recipients: ReadonlyArray<string>;
    readonly cc?: ReadonlyArray<string>;
    readonly replyTo?: string | null;
    readonly attachments?: ReadonlyArray<string>;
    /** Whose letter it is, for a price increase, whose id says nothing of the customer. */
    readonly customerCode?: string;
    readonly withheld: ReadonlyArray<string>;
    readonly subject: string;
    readonly body: string;
    readonly outcome: EmailOutcome;
    readonly detail: string;
    readonly sentBy: string;
  },
) =>
  sql<{ readonly id: number }>`
    INSERT INTO email_sends ${sql.insert({
      document_type: row.documentType,
      document_id: row.documentId,
      send_id: row.sendId ?? null,
      automatic: row.automatic ?? false,
      from_address: MAIL_FROM,
      recipients: [...row.recipients],
      cc: [...(row.cc ?? [])],
      reply_to: row.replyTo ?? "",
      attachments: [...(row.attachments ?? [])],
      customer_code: row.customerCode ?? "",
      withheld: [...row.withheld],
      subject: row.subject,
      body: row.body,
      outcome: row.outcome,
      detail: row.detail,
      sent_by: row.sentBy,
    })}
    RETURNING id
  `.pipe(
    Effect.orDie,
    Effect.map((rows) => rows[0]!.id),
  );

/**
 * Why an email did not go out (email isn't set up here, staging held back every recipient, or
 * Microsoft refused it): what it was about to record is undone.
 */
class NotDelivered extends Schema.TaggedError<NotDelivered>()("NotDelivered", {
  outcome: EmailOutcome,
  detail: Schema.String,
  withheld: Schema.Array(Schema.String),
}) {}

/** A file that goes with an email: attached, or as a link when there is too much to attach. */
export interface EmailFile {
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly read: Effect.Effect<Uint8Array, ValidationFailed>;
  /** Where the record it is from keeps it, for a link to open; a file without gets a copy. */
  readonly kept?: KeptBytes;
}

/** A document's PDF, as the browser made it. */
export const pdfFile = (name: string, content: Uint8Array): EmailFile => ({
  name: `${name}.pdf`,
  contentType: "application/pdf",
  sizeBytes: content.byteLength,
  read: Effect.succeed(content),
});

/** What the email says of the files it links to; `url` writes each link. */
const linksText = (
  links: ReadonlyArray<EmailLink>,
  until: string,
  url: (link: EmailLink) => string,
): string =>
  links.length === 0
    ? ""
    : [
        "",
        "",
        `Too big to attach, so download ${links.length === 1 ? "it" : "them"} here until ${until}:`,
        ...links.map((l) => `${l.fileName}: ${url(l)}`),
      ].join("\n");

/**
 * Emails a document staff pressed send on, with the sender copied and given the replies; the ids
 * of the email's records, one for each of `documentIds` (several invoices in one email are each
 * recorded as emailed).
 *
 * `record` is what the document's own record says once it is sent (a quote's send, a PO's, an
 * acknowledgement marked sent), with every check that can refuse it. It runs first, in a
 * savepoint, with its notifications held back; then the email goes out. Only once Microsoft has
 * taken it is `record` kept and its notifications released. When it does not go out (no mail
 * keys here, staging held back every recipient, Microsoft refused) the savepoint is undone and
 * only the attempt is kept. A refusal by `record` stops it before anything is emailed.
 *
 * Files that come to more than an email takes go as links (EmailLinks.ts), where the sender's
 * `site` is given. The record names them, and never holds a link that opens.
 */
export const emailDocument = <A, E, R>(
  sql: SqlClient.SqlClient,
  input: {
    readonly documentType: string;
    readonly documentIds: ReadonlyArray<number>;
    readonly customerCode?: string;
    /** From `checkedMessage`. */
    readonly message: {
      readonly recipients: ReadonlyArray<string>;
      readonly subject: string;
      readonly body: string;
    };
    readonly record: Effect.Effect<A, E, R>;
    readonly files: (recorded: A) => ReadonlyArray<EmailFile>;
    /** Where the sender's browser has RL One open: what a link starts with. */
    readonly site?: string;
    /** Once it has gone, in the same savepoint; the `quote_sends` row, for a quote. */
    readonly sent?: (recorded: A, result: MailResult) => Effect.Effect<number | null>;
  },
) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    const mailer = yield* Mailer;
    const { site, message } = input;
    const { recipients, subject, body } = message;
    const { cc, replyTo } = senderCopy(user, recipients);
    const attempt = {
      documentType: input.documentType,
      ...(input.customerCode === undefined ? {} : { customerCode: input.customerCode }),
      recipients,
      cc,
      replyTo,
      subject,
      sentBy: user.id,
    };
    const keep = (
      rest: Omit<Parameters<typeof keepEmail>[1], keyof typeof attempt | "documentId">,
    ) =>
      Effect.forEach(input.documentIds, (documentId) =>
        keepEmail(sql, { ...attempt, documentId, ...rest }),
      );
    /** Copies kept for links, to be let go if the email doesn't go. */
    const copies: Array<KeptBytes> = [];

    /** `file` kept where a link can open it. */
    const linkTo = Effect.fnUntraced(function* (at: string, file: EmailFile) {
      let kept = file.kept;
      if (kept === undefined) {
        kept = yield* keepBytes("emailed", yield* file.read);
        copies.push(kept);
      }
      const { name: fileName, contentType } = file;
      return { ...newLink(at), fileName, contentType, kept, own: file.kept === undefined };
    });

    return yield* Effect.gen(function* () {
      const [recorded, jobs] = yield* holdAfterCommit(input.record);
      const files = input.files(recorded);
      const asLink = site === undefined ? [] : goesAsLink(files.map((f) => f.sizeBytes));
      const attachments: Array<MailAttachment> = [];
      const links: Array<EmailLink> = [];
      for (const [i, file] of files.entries()) {
        if (site !== undefined && asLink[i]) {
          links.push(yield* linkTo(site, file));
          continue;
        }
        const { name, contentType } = file;
        attachments.push({ name, contentType, content: yield* file.read });
      }
      const until = linkWorksUntil(new Date(yield* Clock.currentTimeMillis));
      const result = yield* mailer
        .send({
          to: recipients,
          ...(cc.length > 0 ? { cc } : {}),
          ...(replyTo === null ? {} : { replyTo }),
          subject,
          text: `${body}${linksText(links, until, (l) => l.url)}`,
          ...(attachments.length > 0 ? { attachments } : {}),
        })
        .pipe(
          Effect.tapError((e) =>
            Effect.logWarning(`Email failed (${input.documentType}): ${e.message}`),
          ),
          Effect.mapError(
            (e) =>
              new NotDelivered({
                outcome: "failed",
                detail: `Couldn't send: ${e.message}`,
                withheld: [],
              }),
          ),
        );
      if (result.outcome !== "sent") {
        return yield* new NotDelivered({
          outcome: "logged",
          detail: result.detail,
          withheld: result.withheld,
        });
      }
      const sendId = input.sent === undefined ? null : yield* input.sent(recorded, result);
      yield* Effect.forEach(jobs, afterCommit, { discard: true });
      const ids = yield* keep({
        body: `${body}${linksText(links, until, () => "(link)")}`,
        sendId,
        attachments: [
          ...attachments.map((a) => a.name),
          ...links.map((l) => `${l.fileName} (as a link)`),
        ],
        withheld: result.withheld,
        outcome: "sent",
        detail: result.detail,
      });
      yield* keepLinks(sql, ids[0]!, links);
      return ids;
    }).pipe(
      sql.withTransaction,
      Effect.onError(() => Effect.forEach(copies, forgetBytes, { discard: true })),
      Effect.catch((e) => {
        if (e instanceof NotDelivered) {
          const { outcome, detail, withheld } = e;
          return keep({ body, outcome, detail, withheld });
        }
        return e instanceof SqlError ? Effect.die(e) : Effect.fail(e);
      }),
    );
  });
