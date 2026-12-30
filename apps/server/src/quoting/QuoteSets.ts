import {
  CurrentUser,
  InvalidState,
  NotFound,
  partLetter,
  QuoteSet,
  type SaveQuoteSetInput,
  setPartsProblem,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { jsonRows } from "../shared/JsonRows.ts";

/**
 * What part `pq` sells at break `b`: its second price when the customer's copy gives only that
 * one (a partition shipped the other way), else its own.
 */
const SOLD_PRICE = `CASE WHEN pq.copy_prices = 'other'
  THEN round(b.unit_price + coalesce(
         (pq.results->'otherPrice'->'addByQty'->>(trim_scale(b.quantity)::text))::numeric, 0), 3)
  ELSE b.unit_price END`;

/** The parts of set `s`, as a JSON column: `QuoteSetPart`s in order. */
const PARTS_JSON = jsonRows(
  `SELECT sp.seq, pq.quote_no AS "quoteNo", pq.reference, pq.quote_type AS "quoteType", pq.title,
          pq.description, pq.status, sp.per_set AS "perSet",
          -- A part whose parent has gone (its quote was deleted) has its own price again.
          (SELECT pp.seq FROM quote_set_parts pp
           WHERE pp.set_id = sp.set_id AND pp.seq = sp.included_in) AS "includedIn",
          ps.item_no AS "specNo",
          coalesce((SELECT json_agg(json_build_object('quantity', b.quantity::float8,
                                                      'unitPrice', ${SOLD_PRICE}::float8)
                                    ORDER BY b.quantity, b.seq)
                    FROM quote_breaks b
                    WHERE b.quote_id = pq.id AND b.quantity > 0
                      AND NOT (b.quantity = ANY (pq.copy_hidden_quantities))),
                   '[]'::json) AS prices
   FROM quote_set_parts sp JOIN quotes pq ON pq.id = sp.quote_id
   LEFT JOIN specs ps ON ps.id = pq.spec_id
   WHERE sp.set_id = s.id`,
  "x.seq",
);

/** The multi-part quote that quote `q` is in, as a JSON column; null on its own. */
export const QUOTE_SET_JSON = `(
  SELECT json_build_object('id', s.id, 'name', s.name, 'priceBy', s.price_by, 'parts', ${PARTS_JSON})
  FROM quote_set_parts mine JOIN quote_sets s ON s.id = mine.set_id
  WHERE mine.quote_id = q.id)`;

const QuoteRow = Schema.Struct({
  id: Schema.Int,
  quoteNo: Schema.Int,
  reference: Schema.String,
  status: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  setId: Schema.NullOr(Schema.Int),
});
const decodeQuotes = Schema.decodeUnknownEffect(Schema.Array(QuoteRow));
const PartRow = Schema.Struct({
  quoteId: Schema.Int,
  seq: Schema.Int,
  perSet: Schema.Int,
  includedIn: Schema.NullOr(Schema.Int),
  status: Schema.String,
  reference: Schema.String,
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodeSets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String, priceBy: Schema.String })),
);
const decodeSet = Schema.decodeUnknownEffect(QuoteSet);

/**
 * Multi-part quotes (domain QuoteSet.ts): one customer's quotes sold together as parts A, B, C.
 * Each part stays a quote of its own, with its own number, approval and item.
 */
export class QuoteSets extends Context.Service<
  QuoteSets,
  {
    readonly save: (
      input: SaveQuoteSetInput,
    ) => Effect.Effect<QuoteSet, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Takes the set apart; its quotes stay. */
    readonly remove: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
  }
>()("rl-one/quoting/QuoteSets") {
  static readonly layer = Layer.effect(
    QuoteSets,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = (id: number) =>
        sql`
          SELECT s.id, s.name, s.price_by AS "priceBy", ${sql.literal(PARTS_JSON)} AS parts
          FROM quote_sets s WHERE s.id = ${id}
        `.pipe(
          Effect.flatMap(([row]) =>
            decodeSet({
              ...row,
              parts: typeof row?.parts === "string" ? JSON.parse(row.parts) : row?.parts,
            }),
          ),
          Effect.orDie,
        );

      /** The set and its parts, locked; refused once a part has gone to the customer. */
      const lockSet = Effect.fn("QuoteSets.lockSet")(function* (id: number) {
        const [set] = yield* sql`
          SELECT id, name, price_by AS "priceBy" FROM quote_sets WHERE id = ${id} FOR UPDATE
        `.pipe(Effect.flatMap(decodeSets), Effect.orDie);
        if (!set) return yield* new NotFound({ entity: "Multi-part quote", key: String(id) });
        const parts = yield* sql`
          SELECT sp.quote_id AS "quoteId", sp.seq, sp.per_set AS "perSet",
                 sp.included_in AS "includedIn", q.status, q.reference
          FROM quote_set_parts sp JOIN quotes q ON q.id = sp.quote_id
          WHERE sp.set_id = ${id} ORDER BY sp.seq FOR UPDATE OF q
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
        return { set, parts };
      });

      const refuseSent = (parts: ReadonlyArray<typeof PartRow.Type>) => {
        const out = parts.find((p) => p.status !== "draft");
        return out === undefined
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "Quote",
                key: out.reference,
                message: `Part ${partLetter(out.seq)} is ${out.status}, so the parts stay as the customer has them; requote them to change how they go together`,
              }),
            );
      };

      const save = Effect.fn("QuoteSets.save")(
        function* (input: SaveQuoteSetInput) {
          const user = yield* CurrentUser;
          const problem = setPartsProblem(input.parts);
          if (problem !== null) return yield* new ValidationFailed({ message: problem });
          const before = input.id === undefined ? null : yield* lockSet(input.id);
          const quotes = yield* sql`
            SELECT q.id, q.quote_no AS "quoteNo", q.reference, q.status,
                   q.customer_code AS "customerCode",
                   (SELECT sp.set_id FROM quote_set_parts sp WHERE sp.quote_id = q.id) AS "setId"
            FROM quotes q WHERE q.quote_no IN ${sql.in(input.parts.map((p) => p.quoteNo))}
            ORDER BY q.id FOR UPDATE OF q
          `.pipe(Effect.flatMap(decodeQuotes), Effect.orDie);
          const parts: Array<{
            quote: typeof QuoteRow.Type;
            perSet: number;
            includedIn: number | null;
          }> = [];
          for (const part of input.parts) {
            const quote = quotes.find((q) => q.quoteNo === part.quoteNo);
            if (!quote) return yield* new NotFound({ entity: "Quote", key: String(part.quoteNo) });
            if (quote.setId !== null && quote.setId !== input.id) {
              return yield* new ValidationFailed({
                message: `Quote ${quote.reference} is a part of another multi-part quote`,
              });
            }
            parts.push({ quote, perSet: part.perSet, includedIn: part.includedIn });
          }
          const [first] = parts;
          const other = parts.find((p) => p.quote.customerCode !== first!.quote.customerCode);
          if (first!.quote.customerCode === null) {
            return yield* new ValidationFailed({
              message: "Pick the customer before making a multi-part quote",
            });
          }
          if (other) {
            return yield* new ValidationFailed({
              message: `Quote ${other.quote.reference} is another customer's: the parts are quoted to one`,
            });
          }
          const same =
            before !== null &&
            before.set.priceBy === input.priceBy &&
            before.parts.length === parts.length &&
            before.parts.every(
              (p, i) =>
                p.quoteId === parts[i]!.quote.id &&
                p.perSet === parts[i]!.perSet &&
                p.includedIn === parts[i]!.includedIn,
            );
          if (!same) {
            if (before !== null) yield* refuseSent(before.parts);
            const added = parts.find((p) => p.quote.status !== "draft");
            if (added) {
              return yield* new InvalidState({
                entity: "Quote",
                key: added.quote.reference,
                message: `Quote ${added.quote.reference} is ${added.quote.status} and kept as sent; requote it to make it a part`,
              });
            }
          }
          const values = { name: input.name.trim(), price_by: input.priceBy };
          const [row] = yield* (
            input.id === undefined
              ? sql`INSERT INTO quote_sets ${sql.insert({ ...values, created_by: user.id })} RETURNING id`
              : sql`UPDATE quote_sets SET ${sql.update(values)}, updated_at = now()
                    WHERE id = ${input.id} RETURNING id`
          ).pipe(Effect.orDie);
          const id = row!.id as number;
          if (!same) {
            yield* sql`
              DELETE FROM quote_set_parts
              WHERE set_id = ${id} AND quote_id NOT IN ${sql.in(parts.map((p) => p.quote.id))}
            `.pipe(Effect.orDie);
            for (const [i, part] of parts.entries()) {
              yield* sql`
                INSERT INTO quote_set_parts ${sql.insert({
                  quote_id: part.quote.id,
                  set_id: id,
                  seq: i + 1,
                  per_set: part.perSet,
                  included_in: part.includedIn,
                })}
                ON CONFLICT (quote_id) DO UPDATE
                SET seq = excluded.seq, per_set = excluded.per_set,
                    included_in = excluded.included_in
              `.pipe(Effect.orDie);
            }
          }
          return yield* get(id);
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      const remove = Effect.fn("QuoteSets.remove")(
        function* (id: number) {
          const { parts } = yield* lockSet(id);
          yield* refuseSent(parts);
          yield* sql`DELETE FROM quote_set_parts WHERE set_id = ${id}`.pipe(Effect.orDie);
          yield* sql`DELETE FROM quote_sets WHERE id = ${id}`.pipe(Effect.orDie);
        },
        (effect) => effect.pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      );

      return QuoteSets.of({ save, remove });
    }),
  );
}
