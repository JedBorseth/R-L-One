import {
  AckChange,
  AcknowledgementLine,
  AcknowledgementSpecDocument,
  AckSnapshot,
  acknowledgementChanges,
  type CurrentUser,
  IsoDate,
  type ListOrderAcknowledgementsInput,
  MAX_ACKNOWLEDGEMENT_BATCH,
  NotFound,
  OrderAcknowledgement,
  PrintedAddress,
  SalesOrderCharge,
  SalesOrderStatus,
  ValidationFailed,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { CONTACT_NAME } from "../shared/contactName.ts";
import { ACK_CHANGED } from "./ackChanged.ts";
import { ORDER_QUOTES } from "./orderQuotes.ts";

/** An address row as a `PrintedAddress` JSON object (null when the join found no row). */
const addressJson = (alias: string, key: string, name: string) => `
  CASE WHEN ${alias}.${key} IS NULL THEN NULL ELSE json_build_object(
    'name', ${name}, 'lines', ${alias}.address_lines, 'city', ${alias}.city,
    'region', ${alias}.region, 'postcode', ${alias}.postcode, 'country', ${alias}.country,
    'phone', ${alias}.phone) END`;

const Header = Schema.Struct({
  orderNo: Schema.Int,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  invoiceAddress: PrintedAddress,
  deliveryAddress: Schema.NullOr(PrintedAddress),
  customerPo: Schema.String,
  orderedBy: Schema.String,
  paymentTerms: Schema.String,
  currencyCode: Schema.String,
  specialInstructions: Schema.String,
  ackSentAt: Schema.NullOr(Schema.Date),
  ackSentBy: Schema.NullOr(Schema.String),
  changedSinceSent: Schema.Boolean,
  /** What the last one sent said and changed; null for one sent before that was kept. */
  sent: Schema.NullOr(
    Schema.Struct({
      ...AckSnapshot.fields,
      revision: Schema.Int,
      changes: Schema.Array(AckChange),
    }),
  ),
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(Header));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(AcknowledgementLine));
const decodeDocuments = Schema.decodeUnknownEffect(Schema.Array(AcknowledgementSpecDocument));
const decodeCharges = Schema.decodeUnknownEffect(Schema.Array(SalesOrderCharge));
const decodeQuoteNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ reference: Schema.String })),
);
const decodeSettings = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** The part of an acknowledgement a later one is compared with. */
const snapshotOf = (
  ack: Pick<
    OrderAcknowledgement,
    | "customerPo"
    | "deliveryAddress"
    | "invoiceAddress"
    | "specialInstructions"
    | "lines"
    | "charges"
  >,
): AckSnapshot => {
  const to = ack.deliveryAddress ?? ack.invoiceAddress;
  return {
    customerPo: ack.customerPo,
    shipTo: [to.name, ...to.lines, to.city].filter((s) => s.trim() !== "").join(", "),
    specialInstructions: ack.specialInstructions,
    lines: ack.lines.map((l) => ({
      lineNo: l.lineNo,
      partNo: l.partNo,
      description: l.description,
      quantity: l.quantity,
      price: l.price,
      priceUnitText: l.priceUnitText,
      dueOn: l.dueOn,
      customerPo: l.customerPo,
    })),
    charges: ack.charges.map((c) => ({ description: c.description, value: c.value ?? 0 })),
  };
};

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * The order acknowledgement (rl-erp round 22; docs/departures.md): what the
 * customer ordered at what price, when it ships, against which PO and quote, and the one-time
 * charges billed on the first invoice. Marking it sent records when and by whom.
 */
export class AcknowledgementRepo extends Context.Service<
  AcknowledgementRepo,
  {
    readonly get: (orderNo: number) => Effect.Effect<OrderAcknowledgement, NotFound>;
    readonly markSent: (
      orderNo: number,
    ) => Effect.Effect<OrderAcknowledgement, NotFound, CurrentUser>;
    /** A batch run over a range of orders (`PCKp033`), lowest number first. */
    readonly list: (
      input: ListOrderAcknowledgementsInput,
    ) => Effect.Effect<ReadonlyArray<OrderAcknowledgement>, ValidationFailed>;
    /** Marks each order's acknowledgement sent, in one transaction. */
    readonly markAllSent: (
      orderNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<OrderAcknowledgement>, NotFound, CurrentUser>;
  }
>()("rl-one/sales/AcknowledgementRepo") {
  static readonly layer = Layer.effect(
    AcknowledgementRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = Effect.fn("AcknowledgementRepo.get")(function* (orderNo: number) {
        const headerQuery = sql`
          SELECT so.order_no AS "orderNo", so.order_date::text AS "orderDate", so.status,
                 c.code AS "customerCode", c.name AS "customerName",
                 ${sql.literal(addressJson("c", "code", "c.name"))} AS "invoiceAddress",
                 ${sql.literal(addressJson("da", "id", "coalesce(nullif(da.name, ''), c.name)"))}
                   AS "deliveryAddress",
                 so.customer_po AS "customerPo",
                 coalesce(${sql.literal(CONTACT_NAME("ct"))}, '') AS "orderedBy",
                 c.payment_terms AS "paymentTerms",
                 so.currency_code AS "currencyCode",
                 so.special_instructions AS "specialInstructions",
                 so.ack_sent_at AS "ackSentAt",
                 coalesce(nullif(u.name, ''), u.email) AS "ackSentBy",
                 ${sql.literal(ACK_CHANGED("so"))} AS "changedSinceSent",
                 so.ack_sent_snapshot AS sent
          FROM sales_orders so
          JOIN customers c ON c.code = so.customer_code
          LEFT JOIN delivery_addresses da ON da.id = so.delivery_address_id
          LEFT JOIN auth_user u ON u.id = so.ack_sent_by
          LEFT JOIN contacts ct ON ct.id = so.contact_id
          WHERE so.order_no = ${orderNo}
        `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);

        const linesQuery = sql`
          SELECT l.line_no AS "lineNo", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(l.kept_item ->> 'description', ''),
                          nullif(p.description, ''),
                          v.description, '') AS description,
                 coalesce(l.kept_item ->> 'customerRef', v.customer_ref, '') AS "customerRef",
                 CASE WHEN l.customer_po <> so.customer_po THEN l.customer_po ELSE '' END
                   AS "customerPo",
                 coalesce((SELECT q.description FROM quotes q
                           WHERE q.spec_id = s.id AND q.item_version <= v.version_no
                           ORDER BY q.item_version DESC, q.quote_no DESC LIMIT 1), '')
                   AS "quoteDescription",
                 l.quantity::float8 AS quantity, l.price::float8 AS price,
                 l.price_unit_code AS "priceUnitCode",
                 CASE WHEN un.per = 0 THEN 'lot' WHEN un.per = 1 THEN 'each'
                      ELSE 'per ' || to_char(un.per, 'FM999,999,990') END AS "priceUnitText",
                 round(priced_value(l.quantity, l.price, l.price_unit_code), 2)::float8
                   AS "lineValue",
                 l.pallet_price::float8 AS "palletPrice", nullif(coalesce((l.kept_item ->> 'palletQty')::integer, v.pallet_qty), 0)
                   AS "palletQty",
                 l.order_type AS "orderType",
                 l.due_on::text AS "dueOn", l.delivery_ref AS "deliveryRef",
                 CASE WHEN l.own_ship_to THEN coalesce(
                   ${sql.literal(addressJson("lda", "id", "coalesce(nullif(lda.name, ''), lc.name)"))},
                   ${sql.literal(addressJson("lc", "code", "lc.name"))}) END AS "shipTo",
                 coalesce((SELECT json_agg(json_build_object(
                             'seq', co.seq, 'dueOn', co.due_on::text,
                             'quantity', co.quantity::float8, 'reference', co.reference)
                             ORDER BY co.seq)
                           FROM sales_order_call_offs co
                           WHERE co.sales_order_line_id = l.id), '[]'::json) AS "callOffs",
                 l.exact_qty AS "exactQty", l.disposable_pallets AS "disposablePallets",
                 l.rush
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          JOIN customers lc ON lc.code = so.customer_code
          LEFT JOIN delivery_addresses lda ON lda.id = l.delivery_address_id
          CROSS JOIN LATERAL (
            SELECT coalesce((SELECT (r.attributes ->> 'perValue')::numeric FROM reference_codes r
                             WHERE r.kind = 'unit' AND r.code = l.price_unit_code), 1) AS per
          ) un
          -- A cancelled order's says what was cancelled.
          WHERE l.order_no = ${orderNo} AND (l.status <> 'cancelled' OR so.status = 'cancelled')
          ORDER BY l.line_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);

        // Documents on the lines' specs marked to remind staff on the acknowledgement
        // (PCKt001g), once each with the lines they are for.
        const documentsQuery = sql`
          SELECT array_agg(DISTINCT l.line_no ORDER BY l.line_no) AS "lineNos",
                 d.reference, coalesce(d.url, '') AS url, coalesce(d.notes, '') AS notes
          FROM sales_order_lines l
          JOIN parts p ON p.id = l.part_id
          JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN spec_documents d ON d.spec_id = v.spec_id
          WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled'
            AND d.remind_on_acknowledgement
          GROUP BY d.id
          ORDER BY min(l.line_no), d.id
        `.pipe(Effect.flatMap(decodeDocuments), Effect.orDie);

        const chargesQuery = sql`
          SELECT id, description, value::float8 AS value, charge_type AS "chargeType", recurring,
                 invoiced
          FROM sales_order_charges WHERE order_no = ${orderNo} ORDER BY id
        `.pipe(Effect.flatMap(decodeCharges), Effect.orDie);

        // The quote that raised the order, and the one each item version was last quoted on.
        const quotesQuery = sql`
          ${sql.literal(ORDER_QUOTES(String(Number(orderNo))))}
          ORDER BY q.quote_no
        `.pipe(Effect.flatMap(decodeQuoteNos), Effect.orDie);

        const settingsQuery = sql`
          SELECT value FROM quoting_settings WHERE id = 1
        `.pipe(Effect.flatMap(decodeSettings), Effect.orDie);

        // Independent reads: side by side rather than six round trips one after another.
        const [[header], lines, documents, charges, quotes, [settingsRow]] = yield* Effect.all(
          [headerQuery, linesQuery, documentsQuery, chargesQuery, quotesQuery, settingsQuery],
          { concurrency: "unbounded" },
        );
        if (!header) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        const overUnderPct = quotingSettings(settingsRow?.value ?? {}).overUnderPct;

        const cancelled = header.status === "cancelled";
        const shipBy = cancelled ? null : (lines.map((l) => l.dueOn).sort()[0] ?? null);
        const owed = cents(
          // Goods made without invoicing are never billed, so they are no part of the total.
          lines
            .filter((l) => l.orderType !== "works_only")
            .reduce((s, l) => s + (l.lineValue ?? 0), 0) +
            charges.filter((c) => !c.recurring).reduce((s, c) => s + (c.value ?? 0), 0),
        );
        const { sent, ...ofOrder } = header;
        const now = snapshotOf({ ...ofOrder, lines, charges });
        // Marked sent before what it said was kept: revised, without saying what changed.
        const revised = header.changedSinceSent
          ? {
              revision: (sent?.revision ?? 0) + 1,
              changes: sent === null ? [] : acknowledgementChanges(sent, now),
            }
          : { revision: sent?.revision ?? 0, changes: sent?.changes ?? [] };
        return new OrderAcknowledgement({
          ...ofOrder,
          ...revised,
          customerCode: header.customerCode as OrderAcknowledgement["customerCode"],
          currencyCode: header.currencyCode as OrderAcknowledgement["currencyCode"],
          quoteNos: quotes.map((q) => q.reference),
          shipBy,
          lines,
          documents,
          charges,
          total: cancelled ? 0 : owed,
          overUnderPct,
        });
      });

      const markSent = Effect.fn("AcknowledgementRepo.markSent")(
        function* (orderNo: number) {
          const by = yield* actorId;
          yield* sql`SELECT order_no FROM sales_orders WHERE order_no = ${orderNo} FOR UPDATE`;
          // What it says as it goes out, with its revision: the next one tells what changed.
          const going = yield* get(orderNo);
          const snapshot = {
            ...snapshotOf(going),
            revision: going.revision,
            changes: going.changes,
          };
          yield* sql`
            UPDATE sales_orders
            SET ack_sent_at = now(), ack_sent_by = ${by},
                ack_sent_digest = order_ack_digest(order_no),
                ack_sent_snapshot = ${JSON.stringify(snapshot)}::jsonb
            WHERE order_no = ${orderNo}
          `;
          return yield* get(orderNo);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const list = Effect.fn("AcknowledgementRepo.list")(function* (
        input: ListOrderAcknowledgementsInput,
      ) {
        // A run over a range leaves cancelled orders out; one picked by its number is wanted.
        const where = [
          input.orderNos === undefined
            ? sql`so.status <> 'cancelled'`
            : sql.in("so.order_no", input.orderNos),
        ];
        if (input.fromOrderNo !== undefined) where.push(sql`so.order_no >= ${input.fromOrderNo}`);
        if (input.toOrderNo !== undefined) where.push(sql`so.order_no <= ${input.toOrderNo}`);
        if (input.fromDate !== undefined) {
          where.push(sql`so.order_date >= ${input.fromDate}::date`);
        }
        if (input.toDate !== undefined) where.push(sql`so.order_date <= ${input.toDate}::date`);
        if (where.length === 1 && input.orderNos === undefined) {
          return yield* new ValidationFailed({
            message: "Give a range of order numbers or order dates",
          });
        }
        if (input.awaitingOnly) {
          where.push(sql`so.status = 'open'`);
          where.push(sql`${sql.literal(`(so.ack_sent_at IS NULL OR ${ACK_CHANGED("so")})`)}`);
        }
        const rows = yield* sql`
          SELECT so.order_no AS id FROM sales_orders so
          WHERE ${sql.and(where)}
          ORDER BY so.order_no
          LIMIT ${MAX_ACKNOWLEDGEMENT_BATCH + 1}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (rows.length > MAX_ACKNOWLEDGEMENT_BATCH) {
          return yield* new ValidationFailed({
            message: `More than ${MAX_ACKNOWLEDGEMENT_BATCH} orders are in this range: narrow it down`,
          });
        }
        // A few orders at a time: each read is already several queries side by side.
        return yield* Effect.forEach(rows, (row) => get(row.id).pipe(Effect.orDie), {
          concurrency: 4,
        });
      });

      const markAllSent = Effect.fn("AcknowledgementRepo.markAllSent")(
        function* (orderNos: ReadonlyArray<number>) {
          const unique = [...new Set(orderNos)].sort((a, b) => a - b);
          return yield* Effect.forEach(unique, (orderNo) => markSent(orderNo));
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return AcknowledgementRepo.of({ get, markSent, list, markAllSent });
    }),
  );
}
