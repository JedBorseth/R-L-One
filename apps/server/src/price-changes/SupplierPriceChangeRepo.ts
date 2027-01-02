import {
  businessDate,
  type PriceChangeRpcs,
  type PriceIncreaseRounding,
  SupplierPriceChange,
  SupplierPriceChangeLine,
  type SupplierPriceChangeMethod,
  SupplierPriceChangePreview,
  type SupplierPriceChangeSeen,
  SupplierPriceHistoryEntry,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { replaceBands } from "../estimating/priceHistory.ts";
import { actorId } from "../shared/Actor.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr } from "../shared/sqlParts.ts";

type Sent = Payloads<typeof PriceChangeRpcs>;
type ChangeInput = Sent["previewSupplierPriceChange"];

const readMaterials = rowsOf({
  ...Struct.pick(SupplierPriceChangeLine.fields, ["supplierMaterialId", "grade", "currencyCode"]),
  bands: SupplierPriceChangeLine.fields.oldBands,
});
const readChanges = rowsAs(SupplierPriceChange);
const readHistory = rowsAs(SupplierPriceHistoryEntry);
const readWaiting = rowsOf({
  ...Struct.pick(SupplierPriceChange.fields, [
    "id",
    "supplierCode",
    "method",
    "value",
    "rounding",
    "gradeFilter",
    "fluteCode",
    "reason",
  ]),
  by: Schema.NullOr(Schema.String),
});
const readNames = rowsOf({ name: Schema.String });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));

const NONE_IN_RANGE = "No priced supplier material is in the range";

const priceKey = (lines: ReadonlyArray<SupplierPriceChangeSeen>) =>
  lines
    .map(
      (l) =>
        `${l.supplierMaterialId}:${l.oldBands.map((b) => [b.fromFt2, b.toFt2, b.pricePerMsf].join("/")).join(",")}`,
    )
    .sort()
    .join(";");

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** PCKs010's rounding, to whole units. */
export const changedPrice = (
  price: number,
  method: SupplierPriceChangeMethod,
  value: number,
  rounding: PriceIncreaseRounding,
): number => {
  const raw = method === "pct" ? price * (1 + value / 100) : price + value;
  const exact = round4(raw);
  switch (rounding) {
    case "none":
      return exact;
    case "nearest":
      return Math.round(exact);
    case "up":
      return Math.ceil(exact);
    case "down":
      return Math.floor(exact);
  }
};

/**
 * OrderlineBOX PCKs010 Supplier Prices - Global Change. A change dated ahead only waits; `applyDue`
 * puts it in on its day, on the prices there are by then.
 */
export class SupplierPriceChangeRepo extends Context.Service<SupplierPriceChangeRepo>()(
  "rl-one/price-changes/SupplierPriceChangeRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const supplierName = (code: string) =>
        sql`SELECT name FROM suppliers WHERE code = ${code}`.pipe(
          readNames,
          oneOr(notFound("Supplier", code)),
          Effect.map((row) => row.name),
        );

      const linesOf = Effect.fn("SupplierPriceChangeRepo.linesOf")(function* (input: ChangeInput) {
        if (!Number.isFinite(input.value) || input.value === 0) {
          return yield* invalid("Give the change: a % or an amount");
        }
        if (input.method === "pct" && input.value <= -100) {
          return yield* invalid("A % decrease must be under 100%");
        }
        const filter = input.gradeFilter?.trim() ?? "";
        const flute = input.fluteCode?.trim() || null;
        const rows = yield* sql`
          SELECT sm.id AS "supplierMaterialId", m.grade, sm.currency_code AS "currencyCode",
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                            'pricePerMsf', b.price_per_msf::float8) ORDER BY b.band_no)
                   FROM supplier_material_price_bands b WHERE b.supplier_material_id = sm.id
                 ), '[]'::json) AS bands
          FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
          WHERE ${sql.and(
            given(
              sql`sm.supplier_code = ${input.supplierCode}`,
              sql`sm.active`,
              filter !== "" && sql`m.grade ILIKE ${containsPattern(filter)}`,
              flute !== null && sql`m.flute_code = ${flute}`,
            ),
          )}
          ORDER BY m.grade
        `.pipe(readMaterials);
        const lines: Array<SupplierPriceChangeLine> = [];
        for (const { bands: oldBands, ...row } of rows) {
          if (oldBands.length === 0) continue;
          const newBands = oldBands.map((b) => ({
            ...b,
            pricePerMsf: changedPrice(b.pricePerMsf, input.method, input.value, input.rounding),
          }));
          if (newBands.some((b) => b.pricePerMsf < 0)) {
            return yield* invalid(`${row.grade}: the change takes a price below zero`);
          }
          lines.push(new SupplierPriceChangeLine({ ...row, oldBands, newBands }));
        }
        return lines;
      });

      const preview = Effect.fn("SupplierPriceChangeRepo.preview")(function* (input: ChangeInput) {
        return new SupplierPriceChangePreview({
          supplierCode: input.supplierCode,
          supplierName: yield* supplierName(input.supplierCode),
          lines: yield* linesOf(input),
        });
      });

      const changeSelect = sql`
        SELECT ch.id, ch.supplier_code AS "supplierCode", s.name AS "supplierName", ch.method,
               ch.value::float8 AS value, ch.rounding, ch.grade_filter AS "gradeFilter",
               ch.flute_code AS "fluteCode", ch.reason, ch.created_at AS "createdAt",
               u.name AS "createdBy", ch.effective_date::text AS "effectiveDate",
               ch.applied_at AS "appliedAt", ch.problem,
               (SELECT count(*)::int FROM supplier_material_price_history h
                WHERE h.change_id = ch.id) AS materials
        FROM supplier_price_changes ch
        JOIN suppliers s ON s.code = ch.supplier_code
        LEFT JOIN auth_user u ON u.id = ch.created_by
      `;

      const apply = Effect.fn("SupplierPriceChangeRepo.apply")(function* (
        input: Sent["applySupplierPriceChange"],
      ) {
        const today = businessDate();
        const effectiveDate = input.effectiveDate ?? today;
        const waits = effectiveDate > today;
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* invalid("Give the reason for the change");
        }
        yield* supplierName(input.supplierCode);
        const by = yield* actorId;
        const id = yield* Effect.gen(function* () {
          // One change of a supplier's prices at a time, so the next one reads this one's.
          yield* sql`SELECT code FROM suppliers WHERE code = ${input.supplierCode} FOR UPDATE`;
          yield* sql`
                SELECT id FROM supplier_materials WHERE supplier_code = ${input.supplierCode}
                ORDER BY id FOR UPDATE
              `;
          const lines = yield* linesOf(input);
          if (input.seen !== undefined && priceKey(lines) !== priceKey(input.seen)) {
            return yield* invalidState(
              "Supplier",
              input.supplierCode,
              "These prices have changed since your preview, so nothing was changed now",
            );
          }
          if (lines.length === 0) {
            return yield* invalid(NONE_IN_RANGE);
          }
          const { id: changeId } = yield* sql`
                INSERT INTO supplier_price_changes ${sql.insert({
                  supplier_code: input.supplierCode,
                  method: input.method,
                  value: input.value,
                  rounding: input.rounding,
                  grade_filter: input.gradeFilter?.trim() ?? "",
                  flute_code: input.fluteCode?.trim() || null,
                  reason,
                  created_by: by,
                  effective_date: effectiveDate,
                  ...(waits && { applied_at: null }),
                })}
                RETURNING id
              `.pipe(readId);
          if (waits) return changeId;
          for (const line of lines) {
            yield* replaceBands(sql, {
              supplierMaterialId: line.supplierMaterialId,
              bands: line.newBands,
              reason,
              changeId,
            });
          }
          return changeId;
        }).pipe(atomic(sql));
        const [change] = yield* sql`${changeSelect} WHERE ch.id = ${id}`.pipe(readChanges);
        return change!;
      });

      const cancel = Effect.fn("SupplierPriceChangeRepo.cancel")(function* (id: number) {
        const gone = yield* sql`
          DELETE FROM supplier_price_changes WHERE id = ${id} AND applied_at IS NULL RETURNING id
        `.pipe(Effect.orDie);
        if (gone.length > 0) return;
        yield* sql`${changeSelect} WHERE ch.id = ${id}`.pipe(
          readChanges,
          oneOr(notFound("SupplierPriceChange", id)),
        );
        return yield* invalidState(
          "SupplierPriceChange",
          id,
          "These prices are already in: make a change the other way to put them back",
        );
      });

      const applyDue = Effect.fn("SupplierPriceChangeRepo.applyDue")(function* (day: string) {
        const due = yield* sql`
            SELECT id, supplier_code AS "supplierCode", method, value::float8 AS value, rounding,
                   grade_filter AS "gradeFilter", flute_code AS "fluteCode", reason,
                   created_by AS by
            FROM supplier_price_changes
            WHERE applied_at IS NULL AND effective_date <= ${day}::date
            ORDER BY effective_date, id FOR UPDATE
          `.pipe(readWaiting);
        let done = 0;
        for (const change of due) {
          yield* sql`
              SELECT id FROM supplier_materials WHERE supplier_code = ${change.supplierCode}
              ORDER BY id FOR UPDATE
            `;
          const lines = yield* linesOf(change).pipe(
            Effect.catchTag("ValidationFailed", (error) => Effect.succeed(error.message)),
          );
          const problem =
            typeof lines === "string" ? lines : lines.length === 0 ? NONE_IN_RANGE : null;
          // It keeps waiting, and says why, for someone to remove or for the prices to be mended.
          if (typeof lines === "string" || problem !== null) {
            yield* Effect.logWarning(`Supplier price change ${change.id} not put in: ${problem}`);
            yield* sql`UPDATE supplier_price_changes SET problem = ${problem} WHERE id = ${change.id}`;
            continue;
          }
          for (const line of lines) {
            yield* replaceBands(sql, {
              supplierMaterialId: line.supplierMaterialId,
              bands: line.newBands,
              reason: change.reason,
              changeId: change.id,
              changedBy: change.by,
            });
          }
          yield* sql`
              UPDATE supplier_price_changes SET applied_at = now(), problem = ''
              WHERE id = ${change.id}
            `;
          done += 1;
        }
        return done;
      }, atomic(sql));

      const list = Effect.fn("SupplierPriceChangeRepo.list")(
        ({ supplierCode }: Sent["listSupplierPriceChanges"]) =>
          sql`
          ${changeSelect}
          WHERE ${sql.and(given(supplierCode !== undefined && sql`ch.supplier_code = ${supplierCode}`))}
          ORDER BY ch.created_at DESC, ch.id DESC
          LIMIT 200
        `.pipe(readChanges),
      );

      const history = Effect.fn("SupplierPriceChangeRepo.history")(
        ({ supplierMaterialId, supplierCode, changeId }: Sent["listSupplierPriceHistory"]) =>
          sql`
          SELECT h.id, h.supplier_material_id AS "supplierMaterialId",
                 h.supplier_code AS "supplierCode", h.grade, h.change_id AS "changeId",
                 coalesce(sm.currency_code, su.currency_code, 'CAD') AS "currencyCode",
                 h.old_bands AS "oldBands", h.new_bands AS "newBands", h.reason,
                 h.changed_at AS "changedAt", said_by(u.name, h.via_ai) AS "changedBy"
          FROM supplier_material_price_history h
          LEFT JOIN supplier_materials sm ON sm.id = h.supplier_material_id
          LEFT JOIN suppliers su ON su.code = h.supplier_code
          LEFT JOIN auth_user u ON u.id = h.changed_by
          WHERE ${sql.and(
            given(
              supplierMaterialId !== undefined &&
                sql`h.supplier_material_id = ${supplierMaterialId}`,
              supplierCode !== undefined && sql`h.supplier_code = ${supplierCode}`,
              changeId !== undefined && sql`h.change_id = ${changeId}`,
            ),
          )}
          ORDER BY h.changed_at DESC, h.id DESC
          LIMIT 500
        `.pipe(readHistory),
      );

      return { preview, apply, cancel, applyDue, list, history };
    }),
  },
) {
  static readonly layer = Layer.effect(SupplierPriceChangeRepo, SupplierPriceChangeRepo.make);
}
