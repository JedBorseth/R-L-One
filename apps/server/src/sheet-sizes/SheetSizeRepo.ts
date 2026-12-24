import {
  NotFound,
  type SaveSheetSizeSettingsPayload,
  type SaveSupplierSheetLimitPayload,
  SheetSizeSetup,
  SupplierSheetLimit,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";

/**
 * Setup > Supplier sheet limits (Trello card 101; docs/sheet-sizes.md): the smallest and largest
 * sheet each board supplier makes, the order sheet to aim for and the trim a full die cut starts
 * with. Rows start empty; staff add, change and remove them. Each row and the settings record
 * who last changed them and when (a user id with no `auth_user` row is left unrecorded).
 */

const Settings = Schema.Struct({
  targetWidth16ths: Schema.Int,
  targetLength16ths: Schema.Int,
  dieTrim16ths: Schema.Int,
  updatedBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});

export class SheetSizeRepo extends Context.Service<
  SheetSizeRepo,
  {
    readonly setup: Effect.Effect<SheetSizeSetup>;
    readonly saveLimit: (
      input: SaveSupplierSheetLimitPayload,
      userId: string,
    ) => Effect.Effect<SheetSizeSetup, UnknownReference | ValidationFailed>;
    readonly removeLimit: (supplierCode: string) => Effect.Effect<SheetSizeSetup, NotFound>;
    readonly saveSettings: (
      input: SaveSheetSizeSettingsPayload,
      userId: string,
    ) => Effect.Effect<SheetSizeSetup, ValidationFailed>;
  }
>()("rl-one/sheet-sizes/SheetSizeRepo") {
  static readonly layer = Layer.effect(
    SheetSizeRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeLimits = decodeRows(SupplierSheetLimit);
      const decodeSettings = decodeRows(Settings);

      const setup = Effect.gen(function* () {
        const limits = yield* decodeLimits(sql`
          SELECT l.supplier_code AS "supplierCode", s.name AS "supplierName",
                 l.min_width_16ths AS "minWidth16ths", l.min_length_16ths AS "minLength16ths",
                 l.max_width_16ths AS "maxWidth16ths", l.max_length_16ths AS "maxLength16ths",
                 u.name AS "updatedBy",
                 to_char(l.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                   AS "updatedAt"
          FROM supplier_sheet_limits l
          JOIN suppliers s ON s.code = l.supplier_code
          LEFT JOIN auth_user u ON u.id = l.updated_by
          ORDER BY upper(s.name), l.supplier_code
        `);
        const [settings] = yield* decodeSettings(sql`
          SELECT st.target_width_16ths AS "targetWidth16ths",
                 st.target_length_16ths AS "targetLength16ths",
                 st.die_trim_16ths AS "dieTrim16ths",
                 u.name AS "updatedBy",
                 to_char(st.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                   AS "updatedAt"
          FROM sheet_size_settings st
          LEFT JOIN auth_user u ON u.id = st.updated_by
        `);
        return new SheetSizeSetup({
          limits,
          targetWidth16ths: settings?.targetWidth16ths ?? 640,
          targetLength16ths: settings?.targetLength16ths ?? 768,
          dieTrim16ths: settings?.dieTrim16ths ?? 16,
          updatedBy: settings?.updatedBy ?? null,
          updatedAt: settings?.updatedAt ?? new Date(0).toISOString(),
        });
      }).pipe(Effect.withSpan("SheetSizeRepo.setup"));

      const saveLimit = Effect.fn("SheetSizeRepo.saveLimit")(function* (
        input: SaveSupplierSheetLimitPayload,
        userId: string,
      ) {
        if (!(input.maxWidth16ths > 0 && input.maxLength16ths > 0)) {
          return yield* new ValidationFailed({
            message: "Give the largest width and length the supplier makes",
          });
        }
        if (input.minWidth16ths > input.maxWidth16ths) {
          return yield* new ValidationFailed({
            message: "The minimum width is more than the maximum width",
          });
        }
        if (input.minLength16ths > input.maxLength16ths) {
          return yield* new ValidationFailed({
            message: "The minimum length is more than the maximum length",
          });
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
          return yield* new NotFound({ entity: "Supplier sheet limits", key: supplierCode });
        }
        return yield* setup;
      });

      const saveSettings = Effect.fn("SheetSizeRepo.saveSettings")(function* (
        input: SaveSheetSizeSettingsPayload,
        userId: string,
      ) {
        if (!(input.targetWidth16ths > 0 && input.targetLength16ths > 0)) {
          return yield* new ValidationFailed({
            message: "Give the order sheet to aim for a width and a length",
          });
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
  );
}
