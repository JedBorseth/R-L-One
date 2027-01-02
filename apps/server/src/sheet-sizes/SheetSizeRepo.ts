import {
  type SaveSheetSizeSettingsPayload,
  type SaveSupplierSheetLimitPayload,
  SheetSizeSetup,
  SupplierSheetLimit,
  UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { invalid, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";

/**
 * Setup > Supplier sheet limits (Trello card 101; docs/sheet-sizes.md). Who last changed a row is
 * left unrecorded when the user id has no `auth_user` row.
 */

const readLimits = rowsAs(SupplierSheetLimit);
const readSettings = rowsOf(Struct.omit(SheetSizeSetup.fields, ["limits"]));

const UPDATED = (alias: string) => `u.name AS "updatedBy",
  to_char(${alias}.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "updatedAt"`;

export class SheetSizeRepo extends Context.Service<SheetSizeRepo>()(
  "rl-one/sheet-sizes/SheetSizeRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const setup = Effect.gen(function* () {
        const limits = yield* sql`
          SELECT l.supplier_code AS "supplierCode", s.name AS "supplierName",
                 l.min_width_16ths AS "minWidth16ths", l.min_length_16ths AS "minLength16ths",
                 l.max_width_16ths AS "maxWidth16ths", l.max_length_16ths AS "maxLength16ths",
                 ${sql.literal(UPDATED("l"))}
          FROM supplier_sheet_limits l
          JOIN suppliers s ON s.code = l.supplier_code
          LEFT JOIN auth_user u ON u.id = l.updated_by
          ORDER BY upper(s.name), l.supplier_code
        `.pipe(readLimits);
        const [settings] = yield* sql`
          SELECT st.target_width_16ths AS "targetWidth16ths",
                 st.target_length_16ths AS "targetLength16ths",
                 st.die_trim_16ths AS "dieTrim16ths",
                 ${sql.literal(UPDATED("st"))}
          FROM sheet_size_settings st
          LEFT JOIN auth_user u ON u.id = st.updated_by
        `.pipe(readSettings);
        return new SheetSizeSetup({
          limits,
          ...(settings ?? {
            targetWidth16ths: 640,
            targetLength16ths: 768,
            dieTrim16ths: 16,
            updatedBy: null,
            updatedAt: new Date(0).toISOString(),
          }),
        });
      }).pipe(Effect.withSpan("SheetSizeRepo.setup"));

      const saveLimit = Effect.fn("SheetSizeRepo.saveLimit")(function* (
        input: SaveSupplierSheetLimitPayload,
        userId: string,
      ) {
        if (!(input.maxWidth16ths > 0 && input.maxLength16ths > 0)) {
          return yield* invalid("Give the largest width and length the supplier makes");
        }
        if (input.minWidth16ths > input.maxWidth16ths) {
          return yield* invalid("The minimum width is more than the maximum width");
        }
        if (input.minLength16ths > input.maxLength16ths) {
          return yield* invalid("The minimum length is more than the maximum length");
        }
        const supplier = yield* sql`
          SELECT code FROM suppliers WHERE code = ${input.supplierCode}
        `.pipe(Effect.orDie);
        if (supplier.length === 0) {
          return yield* new UnknownReference({ field: "supplierCode", value: input.supplierCode });
        }
        yield* sql`
          INSERT INTO supplier_sheet_limits
            (supplier_code, min_width_16ths, min_length_16ths, max_width_16ths, max_length_16ths,
             updated_by)
          VALUES (${input.supplierCode}, ${input.minWidth16ths}, ${input.minLength16ths},
                  ${input.maxWidth16ths}, ${input.maxLength16ths},
                  (SELECT id FROM auth_user WHERE id = ${userId}))
          ON CONFLICT (supplier_code) DO UPDATE
          SET min_width_16ths = excluded.min_width_16ths,
              min_length_16ths = excluded.min_length_16ths,
              max_width_16ths = excluded.max_width_16ths,
              max_length_16ths = excluded.max_length_16ths,
              updated_by = excluded.updated_by, updated_at = now()
        `.pipe(Effect.orDie);
        return yield* setup;
      });

      const removeLimit = Effect.fn("SheetSizeRepo.removeLimit")(function* (supplierCode: string) {
        const removed = yield* sql`
          DELETE FROM supplier_sheet_limits WHERE supplier_code = ${supplierCode}
          RETURNING supplier_code
        `.pipe(Effect.orDie);
        if (removed.length === 0) {
          return yield* notFound("Supplier sheet limits", supplierCode);
        }
        return yield* setup;
      });

      const saveSettings = Effect.fn("SheetSizeRepo.saveSettings")(function* (
        input: SaveSheetSizeSettingsPayload,
        userId: string,
      ) {
        if (!(input.targetWidth16ths > 0 && input.targetLength16ths > 0)) {
          return yield* invalid("Give the order sheet to aim for a width and a length");
        }
        yield* sql`
          INSERT INTO sheet_size_settings (id, target_width_16ths, target_length_16ths,
                                           die_trim_16ths, updated_by)
          VALUES (true, ${input.targetWidth16ths}, ${input.targetLength16ths},
                  ${input.dieTrim16ths}, (SELECT id FROM auth_user WHERE id = ${userId}))
          ON CONFLICT (id) DO UPDATE
          SET target_width_16ths = excluded.target_width_16ths,
              target_length_16ths = excluded.target_length_16ths,
              die_trim_16ths = excluded.die_trim_16ths,
              updated_by = excluded.updated_by, updated_at = now()
        `.pipe(Effect.orDie);
        return yield* setup;
      });

      return { setup, saveLimit, removeLimit, saveSettings };
    }),
  },
) {
  static readonly layer = Layer.effect(SheetSizeRepo, SheetSizeRepo.make);
}
