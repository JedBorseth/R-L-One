import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Names in the `number_sequences` table, in the order a transaction takes them: an order before
 * its jobs before the POs for their board, a BOL before its invoice.
 */
export const SEQUENCE_NAMES = [
  "spec",
  "quote",
  "sales_order",
  "job",
  "purchase",
  "grn",
  "trip",
  "draft_despatch",
  "bol",
  "invoice",
  "manual_invoice",
  "credit_note",
] as const;
export type SequenceName = (typeof SEQUENCE_NAMES)[number];

/**
 * Takes the locks of the numbers a transaction will use, in the one order (`SEQUENCE_NAMES`),
 * and waits for them. Call it first in a transaction that takes more than one kind of number, or
 * that locks anything else (an order line, an item, a job) before taking one.
 *
 * A number stays locked until its transaction ends, so without this two saves can stop each
 * other: one has the order number and waits for an item, the other has the item and waits for
 * the order number. Postgres then fails one of them. With it, a save waiting for a number holds
 * nothing another could want. Holding a number again later in the transaction does nothing.
 */
export const holdNumbers = (sql: SqlClient.SqlClient, ...names: ReadonlyArray<SequenceName>) =>
  names.length === 0
    ? Effect.void
    : sql`
        SELECT name FROM number_sequences WHERE name IN ${sql.in(names)}
        ORDER BY array_position(${sql.literal(`ARRAY['${SEQUENCE_NAMES.join("','")}']`)}, name)
        FOR UPDATE
      `.pipe(Effect.asVoid, Effect.orDie);

const Row = Schema.Struct({ value: Schema.Int });
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

/**
 * Gap-free document numbers. A series with a ceiling (`max_value`) refuses to go past it, so
 * BOL, invoice and credit note ranges never run into each other; that failure is a defect.
 * `next` locks the sequence row until the surrounding transaction ends, so call it inside the
 * `sql.withTransaction` that writes the document: a rollback then gives the number back. A
 * transaction that locks anything else first calls `holdNumbers` before it.
 */
export class Sequences extends Context.Service<
  Sequences,
  { readonly next: (name: SequenceName) => Effect.Effect<number> }
>()("rl-one/shared/Sequences") {
  static readonly layer = Layer.effect(
    Sequences,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const next = Effect.fn("Sequences.next")(function* (name: SequenceName) {
        const rows = yield* sql`SELECT next_number(${name}) AS value`.pipe(
          Effect.flatMap(decodeRows),
          Effect.orDie,
        );
        return rows[0]!.value;
      });
      return Sequences.of({ next });
    }),
  );
}
