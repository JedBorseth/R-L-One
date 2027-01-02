import {
  businessFormat,
  CurrentUser,
  DeliveryOutcome,
  PROOF_EMAIL_NO_ADDRESS,
  ProofEmail,
  type ProofEmailing,
  type StaffUser,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { readBytes } from "../files/FileStorage.ts";
import { emailAddressOf, keepEmail, senderCopy } from "../mail/emailRecords.ts";
import { MAIL_FROM, Mailer, type MailerService } from "../mail/Mailer.ts";
import { jsonRows } from "../shared/JsonRows.ts";
import { invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";

/**
 * Emailing a despatch's proof of delivery to the customer (docs/transport.md, "Emailing the proof of
 * delivery"): the customer's copy the phone drew, of a delivery our driver confirmed, and never a
 * carrier's signed BOL. By itself only when the outcome is "all good"; otherwise from the BOL.
 *
 * Whoever presses the button is copied and gets the replies. One RL One sends by itself copies nobody
 * and takes its replies at orders@, which the whole desk reads: no one person asked for it.
 */

const PROOF_EMAIL_DOCUMENT = "despatch";

/** Who it goes to, over `despatch_notes d` and its delivery address `da`. */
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
 * What `proofEmailingOf` reads, over `despatch_notes d`, `customers c` and the delivery address `da`
 * (left joined).
 */
export const PROOF_EMAILING_COLUMNS = `
  c.email_proof_of_delivery AS "proofEmailCustomerOn",
  EXISTS (SELECT 1 FROM delivery_customer_copies pdc WHERE pdc.despatch_no = d.despatch_no)
    AS "proofEmailHasCopy",
  (${RECIPIENT}) AS "proofEmailRecipient",
  ${jsonRows(EMAILS, "x.id")} AS "proofEmails"`;

const readEmailing = rowsOf({
  proofEmailCustomerOn: Schema.Boolean,
  proofEmailHasCopy: Schema.Boolean,
  proofEmailRecipient: Schema.NullOr(Schema.String),
  proofEmails: Schema.toCodecJson(Schema.Array(ProofEmail)),
});

export const proofEmailingOf = (row: unknown): Effect.Effect<ProofEmailing> =>
  Effect.succeed([row]).pipe(
    readEmailing,
    Effect.map(([r]) => ({
      customerOn: r!.proofEmailCustomerOn,
      hasCustomerCopy: r!.proofEmailHasCopy,
      recipient: emailAddressOf(r!.proofEmailRecipient),
      emails: r!.proofEmails,
    })),
  );

const Line = Schema.Struct({
  id: Schema.Int,
  description: Schema.String,
  customerRef: Schema.String,
  quantity: Schema.Number,
  customerPo: Schema.String,
});

const LINES = `
  SELECT dl.id, coalesce(nullif(sol.description, ''), dl.kept_item ->> 'description', p.description, '')
           AS description,
         coalesce(dl.kept_item ->> 'customerRef', v.customer_ref, '') AS "customerRef", dl.quantity::float8 AS quantity,
         coalesce(nullif(sol.customer_po, ''), so.customer_po, '') AS "customerPo"
  FROM despatch_lines dl
  JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  JOIN parts p ON p.id = dl.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  WHERE dl.despatch_no = d.despatch_no`;

const Facts = Schema.Struct({
  despatchNo: Schema.Int,
  status: Schema.String,
  customerOn: Schema.Boolean,
  outcome: Schema.NullOr(DeliveryOutcome),
  receiverName: Schema.NullOr(Schema.String),
  capturedAt: Schema.NullOr(Schema.Date),
  recipient: Schema.NullOr(Schema.String),
  hasCopy: Schema.Boolean,
  storageKey: Schema.NullOr(Schema.String),
  content: Schema.NullOr(Schema.Uint8Array),
  /** An automatic email of it has gone out already. */
  autoSent: Schema.Boolean,
  lines: Schema.Array(Line),
});
type Facts = typeof Facts.Type;
const readFacts = rowsAs(Facts);

/** A delivery our driver confirmed. */
type Delivered = Facts & { readonly receiverName: string; readonly capturedAt: Date };
const delivered = (f: Facts): f is Delivered =>
  f.outcome !== null && f.receiverName !== null && f.capturedAt !== null;

const dateFormat = businessFormat("en-US", {
  month: "2-digit",
  day: "2-digit",
  year: "2-digit",
});
const timeFormat = businessFormat("en-US", {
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

/**
 * When it was delivered and who received it, the lines and quantities. Never a price, a cost, a note,
 * a member of staff or the driver's photo.
 */
const proofEmailMessage = ({ despatchNo, receiverName, capturedAt, lines }: Delivered) => {
  const pos = [...new Set(lines.map((l) => l.customerPo.trim()).filter((po) => po !== ""))].join(
    ", ",
  );
  // Nobody has to be named for a load that was refused.
  const [verb, by] =
    receiverName === ""
      ? ["brought to you", ""]
      : ["delivered", `, and received by ${receiverName}`];
  const text = [
    "Hello,",
    "",
    `Your order was ${verb} on ${dateFormat.format(capturedAt)} at ${timeOf(capturedAt)}${by}.`,
    "",
    `Bill of lading: ${despatchNo}`,
    ...(pos ? [`Your PO: ${pos}`] : []),
    "",
    "On this delivery:",
    ...lines.map((l) => {
      const ref = l.customerRef.trim();
      const what = [l.description.trim(), ref && `(your ref ${ref})`].filter(Boolean).join(" ");
      return `- ${quantityFormat.format(l.quantity)} x ${what || "item"}`;
    }),
    "",
    "The signed proof of delivery is attached.",
    "",
    "Thank you for your business,",
    "RL Packaging",
    MAIL_FROM,
  ].join("\n");
  const subject = pos
    ? `Delivered: your PO ${pos} (BOL ${despatchNo})`
    : `Delivered: BOL ${despatchNo}`;
  return { subject, text };
};

export const isJpeg = (data: Uint8Array) =>
  data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;

export class ProofEmails extends Context.Service<ProofEmails>()("rl-one/despatch/ProofEmails", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const factsOf = (despatchNo: number) =>
      sql`
        SELECT d.despatch_no AS "despatchNo", d.status,
               c.email_proof_of_delivery AS "customerOn",
               sd.outcome, sd.receiver_name AS "receiverName",
               sd.captured_at AS "capturedAt",
               (${sql.literal(RECIPIENT)}) AS recipient,
               (pdc.despatch_no IS NOT NULL) AS "hasCopy",
               pdc.storage_key AS "storageKey", pdc.content,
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
        readFacts,
        Effect.map(([facts]) => facts),
      );

    /**
     * Sends the customer's copy and records what happened: that there was nobody to send it to, or
     * Microsoft's refusal, too. `sender` pressed the button; null when RL One sends it by itself.
     */
    const deliver = Effect.fn("ProofEmails.deliver")(function* (
      f: Delivered,
      copy: Uint8Array,
      mailer: MailerService,
      sentBy: string,
      sender: StaffUser | null,
    ) {
      const { subject, text } = proofEmailMessage(f);
      const recipient = emailAddressOf(f.recipient);
      const to = recipient === null ? [] : [recipient];
      const { cc, replyTo } =
        sender === null ? { cc: [], replyTo: MAIL_FROM } : senderCopy(sender, to);
      const keep = (
        result: Pick<Parameters<typeof keepEmail>[1], "outcome" | "detail" | "withheld">,
      ) =>
        keepEmail(sql, {
          documentType: PROOF_EMAIL_DOCUMENT,
          documentId: f.despatchNo,
          automatic: sender === null,
          subject,
          body: text,
          sentBy,
          recipients: to,
          ...(to.length > 0 && { cc, replyTo }),
          outcome: result.outcome,
          detail: result.detail,
          withheld: result.withheld,
        });
      if (to.length === 0) {
        return yield* keep({ outcome: "logged", detail: PROOF_EMAIL_NO_ADDRESS, withheld: [] });
      }
      return yield* mailer
        .send({
          to,
          ...(cc.length > 0 && { cc }),
          ...(replyTo !== null && { replyTo }),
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
        .pipe(
          Effect.catchTag("MailFailed", (e) =>
            Effect.succeed({ outcome: "failed" as const, detail: e.message, withheld: [] }),
          ),
          Effect.flatMap(keep),
        );
    });

    /**
     * Once a delivery our driver confirmed is saved (`afterCommit`). Never fails: what goes wrong is
     * logged, so the driver's confirm stands either way.
     */
    const afterDelivery = Effect.fn("ProofEmails.afterDelivery")(
      function* (input: {
        readonly despatchNo: number;
        readonly customerCopy: Uint8Array | undefined;
        readonly userId: string;
        readonly mailer: MailerService;
      }) {
        // A phone that queued the delivery before it drew a customer's copy: nothing to send.
        if (input.customerCopy === undefined || !isJpeg(input.customerCopy)) return;
        const f = yield* factsOf(input.despatchNo);
        if (
          f?.customerOn &&
          f.status === "confirmed" &&
          f.outcome === "delivered" &&
          delivered(f) &&
          !f.autoSent
        ) {
          yield* deliver(f, input.customerCopy, input.mailer, input.userId, null);
        }
      },
      Effect.catchCause((cause) =>
        Effect.logError("Proof of delivery not emailed after the delivery", cause),
      ),
    );

    /** The id of the email's `email_sends` row. */
    const sendNow = Effect.fn("ProofEmails.sendNow")(function* (despatchNo: number) {
      const refuse = (message: string) => invalidState("Despatch", despatchNo, message);
      const user = yield* CurrentUser;
      const f = yield* factsOf(despatchNo);
      if (f === undefined) return yield* notFound("Despatch", despatchNo);
      if (f.status !== "confirmed") {
        return yield* refuse("The shipment is cancelled: nothing was delivered on it");
      }
      if (!delivered(f)) {
        return yield* refuse(
          "Only a delivery our driver confirmed in driver mode can be emailed, and this BOL has none",
        );
      }
      if (!f.hasCopy) {
        return yield* refuse(
          "The driver's phone sent no customer's copy with this delivery, so there is nothing to email",
        );
      }
      if (!f.customerOn) {
        return yield* refuse(
          "This customer isn't set to get proof of delivery by email: switch on Email proof of delivery on the customer first",
        );
      }
      const copy = yield* readBytes(f);
      if (copy === undefined) {
        return yield* refuse("The customer's copy of the delivery couldn't be found");
      }
      return yield* deliver(f, copy, yield* Mailer, user.id, user);
    });

    return { afterDelivery, sendNow };
  }),
}) {
  static readonly layer = Layer.effect(ProofEmails, ProofEmails.make);
}
