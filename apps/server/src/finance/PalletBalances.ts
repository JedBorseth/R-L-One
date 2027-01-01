import {
  type CurrentUser,
  InvalidState,
  type ListPalletCollectionsInput,
  NotFound,
  PalletBalance,
  PalletCollection,
  PalletCreditDue,
  PalletSettlement,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import type { PageBounds } from "../shared/Paging.ts";

const decodeCollections = Schema.decodeUnknownEffect(
  Schema.Array(
    PalletCollection.mapFields(({ creditDue: _, ...fields }) => ({
      ...fields,
      settled: Schema.NullOr(Schema.toCodecJson(PalletSettlement)),
    })),
  ),
);
const decodeBalances = Schema.decodeUnknownEffect(Schema.Array(PalletBalance));
const decodeDue = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ despatchNo: Schema.Int, ...PalletCreditDue.fields })),
);
const decodeStatuses = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);
const decodeNotes = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      type: Schema.String,
      status: Schema.String,
      customerCode: Schema.String,
    }),
  ),
);

/**
 * Empty pallets counted on the delivery that stands of each BOL, as a FROM item `col`:
 * `despatch_no`, `customer_code`, `captured_at` and `quantity`; and what accounts did, as `pc`
 * (`pallet_credits`), only while it holds: the same count, and a credit note not void. A cancelled
 * BOL delivered nothing, so its count asks for no credit; one settled before stays as settled.
 */
const COLLECTIONS = `
  (SELECT s.despatch_no, d.customer_code, s.captured_at, s.empty_pallets,
          (SELECT sum((e->>'quantity')::int) FROM jsonb_array_elements(s.empty_pallets) e)::int
            AS quantity
   FROM stop_deliveries s JOIN despatch_notes d ON d.despatch_no = s.despatch_no
   WHERE s.empty_pallets <> '[]'::jsonb
     AND (d.status <> 'cancelled'
          OR EXISTS (SELECT 1 FROM pallet_credits kc LEFT JOIN invoices kv ON kv.id = kc.credit_note_id
                     WHERE kc.despatch_no = s.despatch_no AND kv.status IS DISTINCT FROM 'void'))) col
  LEFT JOIN pallet_credits pc
    ON pc.despatch_no = col.despatch_no AND pc.quantity = col.quantity
   AND NOT EXISTS (SELECT 1 FROM invoices v WHERE v.id = pc.credit_note_id AND v.status = 'void')`;

/** How many BOLs with pallets collected wait for accounts: the "Pallets to credit" queue. */
export const PALLETS_TO_CREDIT_COUNT = `(
  SELECT count(*)::int FROM ${COLLECTIONS} WHERE pc.despatch_no IS NULL)`;

/**
 * Invoice line `l` charges for pallets: a BOL's own "Pallets" row, or one typed the same, as a
 * charge or on a manual invoice.
 */
const PALLET_CHARGE = `(l.description ~* '^\\s*pallets?\\M' AND (l.is_charge
  OR (l.part_id IS NULL AND l.sales_order_line_id IS NULL)))`;

/**
 * Pallets given credit for, by customer, with the billed line credited (null when the credit note
 * names none). A credit note for a collection that has no pallet row counts as all of it. A price
 * credit gives money back, not pallets.
 */
const PALLETS_CREDITED = `
  SELECT i.customer_code, l.credited_line_id, l.quantity
  FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
  WHERE i.type = 'credit_note' AND i.status <> 'void' AND NOT l.price_credit AND ${PALLET_CHARGE}
  UNION ALL
  SELECT col.customer_code, NULL, col.quantity
  FROM ${COLLECTIONS}
  WHERE pc.credit_note_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM invoice_lines l
    WHERE l.invoice_id = pc.credit_note_id AND NOT l.price_credit AND ${PALLET_CHARGE})`;

/** Customers' pallets billed, collected and credited (docs/empty-pallets.md). */
export class PalletBalances extends Context.Service<
  PalletBalances,
  {
    readonly collections: (
      input: ListPalletCollectionsInput & PageBounds,
    ) => Effect.Effect<ReadonlyArray<PalletCollection>>;
    readonly balances: (customerCode?: string) => Effect.Effect<ReadonlyArray<PalletBalance>>;
    readonly settle: (input: {
      readonly despatchNo: number;
      readonly creditNoteNo: number | null;
      readonly reason: string | null;
    }) => Effect.Effect<PalletCollection, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/finance/PalletBalances") {
  static readonly layer = Layer.effect(
    PalletBalances,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /**
       * What the waiting collections of `customers` earn. The pallets billed and not credited yet,
       * oldest first, and the pallets collected, oldest first, are each laid end to end: a
       * collection is credited from the billed lines beside it, and what lies past the last one
       * was never billed. Credits that name no billed line take the oldest.
       */
      const creditsDue = (customers: ReadonlyArray<string>) =>
        sql`
          WITH credited AS (${sql.literal(PALLETS_CREDITED)}),
          billed AS (
            SELECT i.customer_code, i.invoice_no, i.invoice_date, i.currency_code, i.exchange_rate, l.id,
                   l.goods_value / l.quantity AS price,
                   l.quantity - coalesce(cr.qty, 0) AS qty,
                   l.goods_value - coalesce(cr.goods, 0) AS goods
            FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
            LEFT JOIN LATERAL (
              SELECT sum(cl.quantity) FILTER (WHERE NOT cl.price_credit) AS qty,
                     sum(cl.goods_value) AS goods
              FROM invoice_lines cl JOIN invoices ci ON ci.id = cl.invoice_id
              WHERE cl.credited_line_id = l.id AND ci.status <> 'void'
            ) cr ON true
            WHERE i.customer_code IN ${sql.in(customers)} AND i.type <> 'credit_note'
              AND i.status <> 'void' AND l.quantity > 0 AND ${sql.literal(PALLET_CHARGE)}
          ),
          pool AS (
            SELECT *, sum(qty) OVER (PARTITION BY customer_code
                                     ORDER BY invoice_date, invoice_no, id) AS upto
            FROM billed WHERE qty > 0 AND goods > 0
          ),
          waiting AS (
            SELECT col.despatch_no, col.customer_code, col.quantity AS qty,
                   sum(col.quantity) OVER (PARTITION BY col.customer_code
                                           ORDER BY col.captured_at, col.despatch_no)
                     + coalesce((SELECT sum(c.quantity) FROM credited c
                                 WHERE c.customer_code = col.customer_code
                                   AND c.credited_line_id IS NULL), 0) AS upto
            FROM ${sql.literal(COLLECTIONS)}
            WHERE pc.despatch_no IS NULL AND col.customer_code IN ${sql.in(customers)}
          )
          SELECT w.despatch_no AS "despatchNo", p.invoice_no AS "invoiceNo",
                 p.currency_code AS "currencyCode", p.exchange_rate::float8 AS "exchangeRate", d.qty::float8 AS quantity,
                 round(p.price, 2)::float8 AS price,
                 least(round(p.price * d.qty, 2), p.goods)::float8 AS value
          FROM waiting w JOIN pool p ON p.customer_code = w.customer_code
          CROSS JOIN LATERAL (
            SELECT least(p.upto, w.upto) - greatest(p.upto - p.qty, w.upto - w.qty) AS qty) d
          WHERE d.qty > 0
          ORDER BY w.despatch_no, p.upto
        `.pipe(Effect.flatMap(decodeDue), Effect.orDie);

      const select = Effect.fnUntraced(function* (
        where: ReadonlyArray<Statement.Fragment>,
        limit = 500,
        offset = 0,
      ) {
        const rows = yield* sql`
          SELECT col.despatch_no AS "despatchNo", col.customer_code AS "customerCode",
                 c.name AS "customerName", col.captured_at::date::text AS "collectedOn",
                 (SELECT json_agg(json_build_object(
                           'size', coalesce(nullif(rc.description, ''), e->>'code'),
                           'quantity', (e->>'quantity')::int) ORDER BY e->>'code')
                  FROM jsonb_array_elements(col.empty_pallets) e
                  LEFT JOIN reference_codes rc
                    ON rc.kind = 'pallet_type' AND rc.code = e->>'code') AS sizes,
                 col.quantity,
                 CASE WHEN pc.despatch_no IS NOT NULL THEN json_build_object(
                   'creditNoteNo', cn.invoice_no, 'creditNoteStatus', cn.status,
                   'reason', pc.reason, 'at', pc.settled_at,
                   'by', (SELECT u.name FROM auth_user u WHERE u.id = pc.settled_by)) END
                   AS settled
          FROM ${sql.literal(COLLECTIONS)}
          JOIN customers c ON c.code = col.customer_code
          LEFT JOIN invoices cn ON cn.id = pc.credit_note_id
          WHERE ${sql.and(where)}
          ORDER BY col.captured_at DESC, col.despatch_no DESC
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeCollections), Effect.orDie);
        const customers = [
          ...new Set(rows.filter((r) => r.settled === null).map((r) => r.customerCode)),
        ];
        const due = customers.length === 0 ? [] : yield* creditsDue(customers);
        return rows.map(
          (row): PalletCollection => ({
            ...row,
            creditDue: due.flatMap(({ despatchNo, ...credit }) =>
              despatchNo === row.despatchNo ? [credit] : [],
            ),
          }),
        );
      });

      const collections = Effect.fn("PalletBalances.collections")(
        (input: ListPalletCollectionsInput & PageBounds) =>
          select(
            [
              ...(input.customerCode === undefined
                ? []
                : [sql`col.customer_code = ${input.customerCode}`]),
              ...(input.waiting === undefined
                ? []
                : [input.waiting ? sql`pc.despatch_no IS NULL` : sql`pc.despatch_no IS NOT NULL`]),
            ],
            input.limit,
            input.offset,
          ),
      );

      const balances = Effect.fn("PalletBalances.balances")((customerCode?: string) =>
        sql`
          SELECT c.code AS "customerCode", c.name AS "customerName",
                 coalesce(sum(m.billed), 0)::float8 AS billed,
                 coalesce(sum(m.collected), 0)::int AS collected,
                 coalesce(sum(m.credited), 0)::float8 AS credited,
                 coalesce(sum(m.to_credit), 0)::int AS "toCredit"
          FROM (
            SELECT i.customer_code,
                   l.quantity AS billed, NULL::int AS collected, NULL::numeric AS credited,
                   NULL::int AS to_credit
            FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
            WHERE i.type <> 'credit_note' AND i.status <> 'void'
              AND ${sql.literal(PALLET_CHARGE)}
            UNION ALL
            SELECT cr.customer_code, NULL, NULL, cr.quantity, NULL
            FROM (${sql.literal(PALLETS_CREDITED)}) cr
            UNION ALL
            SELECT col.customer_code, NULL, col.quantity, NULL,
                   CASE WHEN pc.despatch_no IS NULL THEN col.quantity END
            FROM ${sql.literal(COLLECTIONS)}
          ) m
          JOIN customers c ON c.code = m.customer_code
          ${customerCode === undefined ? sql`` : sql`WHERE c.code = ${customerCode}`}
          GROUP BY c.code, c.name
          ORDER BY coalesce(sum(m.billed), 0) - coalesce(sum(m.collected), 0) DESC, c.code
        `.pipe(Effect.flatMap(decodeBalances), Effect.orDie),
      );

      const settle = Effect.fn("PalletBalances.settle")(
        function* (input: {
          readonly despatchNo: number;
          readonly creditNoteNo: number | null;
          readonly reason: string | null;
        }) {
          const { despatchNo, creditNoteNo } = input;
          const key = String(despatchNo);
          const fail = (message: string) => Effect.fail(new ValidationFailed({ message }));
          const why = input.reason?.trim() ?? "";
          const locked = yield* sql`
            SELECT status FROM despatch_notes WHERE despatch_no = ${despatchNo} FOR UPDATE
          `.pipe(Effect.flatMap(decodeStatuses), Effect.orDie);
          if (locked.length === 0) return yield* new NotFound({ entity: "Despatch", key });
          const find = select([sql`col.despatch_no = ${despatchNo}`]);
          const [collection] = yield* find;
          if (!collection) {
            return yield* new InvalidState({
              entity: "Despatch",
              key,
              message: `No empty pallets were collected on BOL ${despatchNo}`,
            });
          }
          if (creditNoteNo === null && input.reason === null) {
            if (locked[0]!.status === "cancelled") {
              return yield* new InvalidState({
                entity: "Despatch",
                key,
                message: `BOL ${despatchNo} is cancelled, so its pallets can't wait for a credit again`,
              });
            }
            yield* sql`DELETE FROM pallet_credits WHERE despatch_no = ${despatchNo}`.pipe(
              Effect.orDie,
            );
            return (yield* find)[0]!;
          }
          if (creditNoteNo !== null && why !== "") {
            return yield* fail("Give the credit note or a reason, not both");
          }
          if (creditNoteNo === null && why === "") {
            return yield* fail("Say why no credit is due");
          }
          let creditId: number | null = null;
          if (creditNoteNo !== null) {
            const [note] = yield* sql`
              SELECT id, type, status, customer_code AS "customerCode"
              FROM invoices WHERE invoice_no = ${creditNoteNo}
            `.pipe(Effect.flatMap(decodeNotes), Effect.orDie);
            if (!note) return yield* new NotFound({ entity: "Invoice", key: String(creditNoteNo) });
            if (note.type !== "credit_note") {
              return yield* fail(`${creditNoteNo} is an invoice, not a credit note`);
            }
            if (note.customerCode !== collection.customerCode) {
              return yield* fail(`Credit note ${creditNoteNo} is for another customer`);
            }
            if (note.status === "void") {
              return yield* fail(`Credit note ${creditNoteNo} is void`);
            }
            creditId = note.id;
          }
          yield* sql`
            INSERT INTO pallet_credits (despatch_no, quantity, credit_note_id, reason, settled_by)
            VALUES (${despatchNo}, ${collection.quantity}, ${creditId}, ${why}, ${yield* actorId})
            ON CONFLICT (despatch_no) DO UPDATE SET
              quantity = excluded.quantity, credit_note_id = excluded.credit_note_id,
              reason = excluded.reason, settled_by = excluded.settled_by, settled_at = now()
          `.pipe(Effect.orDie);
          return (yield* find)[0]!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return PalletBalances.of({ collections, balances, settle });
    }),
  );
}
