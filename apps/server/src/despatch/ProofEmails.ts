import {
  BUSINESS_TIME_ZONE,
  CurrentUser,
  DeliveryOutcome,
  type EmailOutcome,
  InvalidState,
  NotFound,
  PROOF_EMAIL_NO_ADDRESS,
  ProofEmail,
  type ProofEmailing,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readBytes } from "../files/FileStorage.ts";
import { MAIL_FROM, Mailer, type MailerService, type MailResult } from "../mail/Mailer.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";

/**
 * Emailing a despatch's proof of delivery to the customer (docs/transport.md, "Emailing the
 * proof of delivery"; the owner's decisions of 2026-12-29):
 *
 * - only for a customer whose "Email proof of delivery" switch is on;
 * - only for a delivery our driver confirmed in driver mode, never a carrier's signed BOL
 *   uploaded as a scan;
 * - with the customer's copy the phone drew attached: the signature, never the photo;
 * - by itself only when the outcome is "all good"; otherwise (or to send one again) from the
 *   BOL's "Email proof of delivery";
 * - to the delivery address's contact email, else the order's contact (who ordered, else the
 *   contact on the item ordered), else nobody, which is recorded.
 *
 * Every attempt is an `email_sends` row with `document_type` "despatch".
 */

/** `email_sends.document_type` of a despatch's proof of delivery. */
export const PROOF_EMAIL_DOCUMENT = "despatch";

/**
 * Where a despatch's proof of delivery is emailed, for a read over `despatch_notes d` joined to
 * `delivery_addresses da` on its delivery address: the address's contact email, else that
 * of who placed one of its orders, else the contact on the item of one of its lines.
 */
const RECIPIENT = `
  coalesce(
    nullif(btrim(da.contact_email), ''),
    (SELECT btrim(oct.email) FROM despatch_lines odl
     JOIN sales_order_lines osol ON osol.id = odl.sales_order_line_id
     JOIN sales_orders oso ON oso.order_no = osol.order_no
     JOIN contacts oct ON oct.id = oso.contact_id
     WHERE odl.despatch_no = d.despatch_no AND btrim(oct.email) <> ''
     ORDER BY odl.id LIMIT 1),
    (SELECT btrim(rct.email) FROM despatch_lines rdl
     JOIN parts rp ON rp.id = rdl.part_id
     JOIN spec_versions rv ON rv.id = rp.spec_version_id
     JOIN contacts rct ON rct.id = rv.contact_id
     WHERE rdl.despatch_no = d.despatch_no AND btrim(rct.email) <> ''
     ORDER BY rdl.id LIMIT 1))`;

const EMAILS = `
  SELECT es.id, es.automatic, es.recipients, es.withheld, es.subject, es.outcome, es.detail,
         es.sent_at AS "sentAt", eu.name AS "sentByName"
  FROM email_sends es LEFT JOIN auth_user eu ON eu.id = es.sent_by
  WHERE es.document_type = '${PROOF_EMAIL_DOCUMENT}' AND es.document_id = d.despatch_no`;

/**
 * The columns `proofEmailingOf` reads, for a read over `despatch_notes d`, `customers c` and
 * `delivery_addresses da` (the despatch's delivery address, left joined).
 */
export const PROOF_EMAILING_COLUMNS = `
  c.email_proof_of_delivery AS "proofEmailCustomerOn",
  EXISTS (SELECT 1 FROM delivery_customer_copies pdc WHERE pdc.despatch_no = d.despatch_no)
    AS "proofEmailHasCopy",
  (${RECIPIENT}) AS "proofEmailRecipient",
  ${jsonRows(EMAILS, "x.id")} AS "proofEmails"`;

const decodeEmailingRow = Schema.decodeUnknownEffect(
  Schema.Struct({
    proofEmailCustomerOn: Schema.Boolean,
    proofEmailHasCopy: Schema.Boolean,
    proofEmailRecipient: Schema.NullOr(Schema.String),
    proofEmails: Schema.Unknown,
  }),
);
const decodeEmails = decodeJsonRows(ProofEmail);

/** A plausible email address, or null: a typo in a contact's email is no address. */
export const emailAddressOf = (text: string | null): string | null => {
  const address = text?.trim() ?? "";
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(address) ? address : null;
};

/** A despatch's `ProofEmailing`, from a row read with `PROOF_EMAILING_COLUMNS`. */
export const proofEmailingOf = (row: unknown): Effect.Effect<ProofEmailing> =>
  Effect.gen(function* () {
    const r = yield* decodeEmailingRow(row).pipe(Effect.orDie);
    return {
      customerOn: r.proofEmailCustomerOn,
      hasCustomerCopy: r.proofEmailHasCopy,
      recipient: emailAddressOf(r.proofEmailRecipient),
      emails: yield* decodeEmails(r.proofEmails),
    };
  });

const Line = Schema.Struct({
  id: Schema.Int,
  description: Schema.String,
  customerRef: Schema.String,
  quantity: Schema.Number,
  customerPo: Schema.String,
});
type Line = typeof Line.Type;
const decodeLines = decodeJsonRows(Line);

const LINES = `
  SELECT dl.id, coalesce(nullif(sol.description, ''), p.description, '') AS description,
         coalesce(v.customer_ref, '') AS "customerRef", dl.quantity::float8 AS quantity,
         coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo"
  FROM despatch_lines dl
  JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  JOIN parts p ON p.id = dl.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  WHERE dl.despatch_no = d.despatch_no`;

const decodeFacts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      despatchNo: Schema.Int,
      status: Schema.String,
      customerOn: Schema.Boolean,
      outcome: Schema.NullOr(DeliveryOutcome),
      receiverName: Schema.NullOr(Schema.String),
      capturedAt: Schema.NullOr(Schema.Date),
      recipient: Schema.NullOr(Schema.String),
      hasCopy: Schema.Boolean,
      copyKey: Schema.NullOr(Schema.String),
      copyContent: Schema.NullOr(Schema.Uint8Array),
      autoSent: Schema.Boolean,
      lines: Schema.Unknown,
    }),
  ),
);

/** What a proof of delivery email needs to know about despatch `despatchNo`. */
interface Facts {
  readonly despatchNo: number;
  readonly status: string;
  readonly customerOn: boolean;
  readonly outcome: DeliveryOutcome | null;
  readonly receiverName: string | null;
  readonly capturedAt: Date | null;
  readonly recipient: string | null;
  readonly hasCopy: boolean;
  readonly copyKey: string | null;
  readonly copyContent: Uint8Array | null;
  /** An automatic email of it has gone out already. */
  readonly autoSent: boolean;
  readonly lines: ReadonlyArray<Line>;
}

const dateFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  month: "2-digit",
  day: "2-digit",
  year: "2-digit",
});
const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: BUSINESS_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

/** "9:05 AM", with a plain space (ICU puts a narrow no-break space before AM). */
const timeOf = (at: Date) => {
  const parts = timeFormat.formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()}`;
};
const quantityFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** The customer's POs on the despatch, each once, in line order. */
const posOf = (lines: ReadonlyArray<Line>) => [
  ...new Set(lines.map((l) => l.customerPo.trim()).filter((po) => po !== "")),
];

/**
 * The email: "Delivered: your PO … (BOL …)", and a plain-text body with when it was delivered
 * and who received it, the lines and quantities, and RL Packaging's closing. Never a price, a
 * cost, a note, a member of staff or the driver's photo.
 */
export const proofEmailMessage = (facts: {
  readonly despatchNo: number;
  readonly receiverName: string;
  readonly capturedAt: Date;
  readonly lines: ReadonlyArray<Line>;
}) => {
  const pos = posOf(facts.lines);
  const subject =
    pos.length > 0
      ? `Delivered: your PO ${pos.join(", ")} (BOL ${facts.despatchNo})`
      : `Delivered: BOL ${facts.despatchNo}`;
  const lines = facts.lines.map((l) => {
    const ref = l.customerRef.trim();
    const what = [l.description.trim(), ref ? `(your ref ${ref})` : ""].filter(Boolean).join(" ");
    return `- ${quantityFormat.format(l.quantity)} x ${what || "item"}`;
  });
  const text = [
    "Hello,",
    "",
    `Your order was delivered on ${dateFormat.format(facts.capturedAt)} at ${timeOf(facts.capturedAt)}, and received by ${facts.receiverName}.`,
    "",
    `Bill of lading: ${facts.despatchNo}`,
    ...(pos.length > 0 ? [`Your PO: ${pos.join(", ")}`] : []),
    "",
    "On this delivery:",
    ...lines,
    "",
    "The signed proof of delivery is attached.",
    "",
    "Thank you for your business,",
    "RL Packaging",
    MAIL_FROM,
  ].join("\n");
  return { subject, text };
};

const isJpeg = (data: Uint8Array) => data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

export class ProofEmails extends Context.Service<
  ProofEmails,
  {
    /**
     * After a delivery our driver confirmed is saved (`afterCommit`): emails the customer's copy
     * when the customer is switched on, the outcome is all good and no automatic email of it
     * has gone out. Never fails: a mail that can't go out is recorded, and anything unexpected
     * is logged, so the driver's confirm stands either way.
     */
    readonly afterDelivery: (input: {
      readonly despatchNo: number;
      readonly customerCopy: Uint8Array | undefined;
      /** Who confirmed it (the driver, or despatch staff covering): the email's `sent_by`. */
      readonly userId: string;
      /** The request's mailer, as the job runs after the answer has gone. */
      readonly mailer: MailerService;
    }) => Effect.Effect<void>;
    /** The BOL's "Email proof of delivery": send it now. The id of its `email_sends` row. */
    readonly sendNow: (
      despatchNo: number,
    ) => Effect.Effect<number, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/despatch/ProofEmails") {
  static readonly layer = Layer.effect(
    ProofEmails,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const facts = (despatchNo: number) =>
        sql`
          SELECT d.despatch_no AS "despatchNo", d.status,
                 c.email_proof_of_delivery AS "customerOn",
                 sd.outcome, sd.receiver_name AS "receiverName",
                 sd.captured_at AS "capturedAt",
                 (${sql.literal(RECIPIENT)}) AS recipient,
                 (pdc.despatch_no IS NOT NULL) AS "hasCopy",
                 pdc.storage_key AS "copyKey", pdc.content AS "copyContent",
                 EXISTS (SELECT 1 FROM email_sends es
                         WHERE es.document_type = ${PROOF_EMAIL_DOCUMENT}
                           AND es.document_id = d.despatch_no
                           AND es.automatic AND es.outcome = 'sent') AS "autoSent",
                 ${sql.literal(jsonRows(LINES, "x.id"))} AS lines
          FROM despatch_notes d
          JOIN customers c ON c.code = d.customer_code
          LEFT JOIN delivery_addresses da ON da.id = d.delivery_address_id
          LEFT JOIN stop_deliveries sd ON sd.despatch_no = d.despatch_no
          LEFT JOIN delivery_customer_copies pdc ON pdc.despatch_no = d.despatch_no
          WHERE d.despatch_no = ${despatchNo}
        `.pipe(
          Effect.flatMap(decodeFacts),
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row === undefined
              ? Effect.succeed(undefined)
              : decodeLines(row.lines).pipe(
                  Effect.map(
                    (lines): Facts => ({
                      ...row,
                      recipient: emailAddressOf(row.recipient),
                      lines,
                    }),
                  ),
                ),
          ),
        );

      /** Keeps the record of an attempt; its id. */
      const record = (row: {
        readonly despatchNo: number;
        readonly automatic: boolean;
        readonly recipients: ReadonlyArray<string>;
        readonly withheld: ReadonlyArray<string>;
        readonly subject: string;
        readonly body: string;
        readonly outcome: EmailOutcome;
        readonly detail: string;
        readonly sentBy: string;
      }) =>
        sql<{ readonly id: number }>`
          INSERT INTO email_sends ${sql.insert({
            document_type: PROOF_EMAIL_DOCUMENT,
            document_id: row.despatchNo,
            automatic: row.automatic,
            from_address: MAIL_FROM,
            recipients: [...row.recipients],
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
       * Sends the customer's copy to the despatch's recipient and records what happened: with no
       * recipient nothing is sent and that is recorded; a refusal from Microsoft is recorded as
       * failed.
       */
      const deliver = Effect.fn("ProofEmails.deliver")(function* (
        f: Facts & { readonly receiverName: string; readonly capturedAt: Date },
        copy: Uint8Array,
        options: {
          readonly automatic: boolean;
          readonly sentBy: string;
          readonly mailer: MailerService;
        },
      ) {
        const { subject, text } = proofEmailMessage(f);
        const base = {
          despatchNo: f.despatchNo,
          automatic: options.automatic,
          subject,
          body: text,
          sentBy: options.sentBy,
        };
        if (f.recipient === null) {
          return yield* record({
            ...base,
            recipients: [],
            withheld: [],
            outcome: "logged",
            detail: PROOF_EMAIL_NO_ADDRESS,
          });
        }
        const to = [f.recipient];
        const result: MailResult | { readonly failed: string } = yield* options.mailer
          .send({
            to,
            subject,
            text,
            attachments: [
              {
                name: `proof-of-delivery-BOL-${f.despatchNo}.jpg`,
                contentType: "image/jpeg",
                content: copy,
              },
            ],
          })
          .pipe(Effect.catchTag("MailFailed", (e) => Effect.succeed({ failed: e.message })));
        if ("failed" in result) {
          return yield* record({
            ...base,
            recipients: to,
            withheld: [],
            outcome: "failed",
            detail: result.failed,
          });
        }
        return yield* record({
          ...base,
          recipients: to,
          withheld: result.withheld,
          outcome: result.outcome,
          detail: result.detail,
        });
      });

      const afterDelivery = Effect.fn("ProofEmails.afterDelivery")(
        function* (input: {
          readonly despatchNo: number;
          readonly customerCopy: Uint8Array | undefined;
          readonly userId: string;
          readonly mailer: MailerService;
        }) {
          // A phone that queued the delivery before it drew a customer's copy: nothing to send.
          if (input.customerCopy === undefined || !isJpeg(input.customerCopy)) return;
          const f = yield* facts(input.despatchNo);
          if (
            f === undefined ||
            !f.customerOn ||
            f.status !== "confirmed" ||
            f.outcome !== "delivered" ||
            f.receiverName === null ||
            f.capturedAt === null ||
            f.autoSent
          ) {
            return;
          }
          yield* deliver(
            { ...f, receiverName: f.receiverName, capturedAt: f.capturedAt },
            input.customerCopy,
            {
              automatic: true,
              sentBy: input.userId,
              mailer: input.mailer,
            },
          );
        },
        Effect.catchCause((cause) =>
          Effect.logError("Proof of delivery not emailed after the delivery", cause),
        ),
      );

      const refuse = (despatchNo: number, message: string) =>
        new InvalidState({ entity: "Despatch", key: String(despatchNo), message });

      const sendNow = Effect.fn("ProofEmails.sendNow")(function* (despatchNo: number) {
        const user = yield* CurrentUser;
        const f = yield* facts(despatchNo);
        if (f === undefined)
          return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
        if (f.status !== "confirmed") {
          return yield* refuse(
            despatchNo,
            "The shipment is cancelled: nothing was delivered on it",
          );
        }
        if (f.outcome === null || f.receiverName === null || f.capturedAt === null) {
          return yield* refuse(
            despatchNo,
            "Only a delivery our driver confirmed in driver mode can be emailed, and this BOL has none",
          );
        }
        if (!f.hasCopy) {
          return yield* refuse(
            despatchNo,
            "The driver's phone sent no customer's copy with this delivery, so there is nothing to email",
          );
        }
        if (!f.customerOn) {
          return yield* refuse(
            despatchNo,
            "This customer isn't set to get proof of delivery by email: switch on Email proof of delivery on the customer first",
          );
        }
        const copy = yield* readBytes({ storageKey: f.copyKey, content: f.copyContent });
        if (copy === undefined) {
          return yield* refuse(despatchNo, "The customer's copy of the delivery couldn't be found");
        }
        return yield* deliver(
          { ...f, receiverName: f.receiverName, capturedAt: f.capturedAt },
          copy,
          {
            automatic: false,
            sentBy: user.id,
            mailer: yield* Mailer,
          },
        );
      });

      return ProofEmails.of({ afterDelivery, sendNow });
    }),
  );
}
