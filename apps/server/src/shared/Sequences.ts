import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** Names in the `number_sequences` table. */
export type SequenceName =
  | "spec"
  | "sales_order"
  | "stock_job"
  | "po_bought_in"
  | "po_sundry"
  | "po_board"
  | "grn"
  | "despatch"
  | "manual_invoice"
  | "credit_note"
  | "quote";

const Row = Schema.Struct({ value: Schema.Int });
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));

/**
 * Gap-free document numbers. A series with a ceiling (`max_value`) refuses to go past it, so
 * the PO and invoice ranges never run into each other; that failure is a defect. `next` locks the sequence row until the surrounding
 * transaction ends, so call it inside the `sql.withTransaction` that writes the document:
 * a rollback then gives the number back.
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
