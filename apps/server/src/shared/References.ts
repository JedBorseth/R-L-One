import { UnknownReference } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

/** The `reference_codes.kind` values. Keep in step with the migration's CHECK list. */
export type ReferenceKind =
  | "rep"
  | "sales_coordinator"
  | "area"
  | "classification"
  | "market"
  | "sector"
  | "enquiry_source"
  | "lapsed_reason"
  | "lost_reason"
  | "outcome"
  | "delivery_code"
  | "zone"
  | "crm_task_type"
  | "unit"
  | "pallet_type"
  | "currency"
  | "tax_code"
  | "operation_code"
  | "cost_centre"
  | "outside_process"
  | "reason"
  | "operator"
  | "warehouse"
  | "location"
  | "standard_po_note"
  | "charge_type";

/**
 * Validates codes before a write, so a bad code fails with `UnknownReference` naming the
 * field instead of a foreign-key defect. The composite foreign keys stay as the backstop.
 */
export class References extends Context.Service<
  References,
  {
    /** Fails unless `code` is an active code of `kind`. `null`/`undefined` pass. */
    readonly check: (
      field: string,
      kind: ReferenceKind,
      code: string | null | undefined,
    ) => Effect.Effect<void, UnknownReference>;
  }
>()("rl-one/shared/References") {
  static readonly layer = Layer.effect(
    References,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const check = Effect.fn("References.check")(function* (
        field: string,
        kind: ReferenceKind,
        code: string | null | undefined,
      ) {
        if (code === null || code === undefined) return;
        const rows = yield* sql`
          SELECT 1 AS ok FROM reference_codes WHERE kind = ${kind} AND code = ${code} AND active
        `.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new UnknownReference({ field, value: code });
      });
      return References.of({ check });
    }),
  );
}
