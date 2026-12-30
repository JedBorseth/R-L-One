import {
  businessDate,
  type CurrentUser,
  InvalidState,
  IsoDate,
  NotFound,
  type PriceIncreaseRounding,
  SupplierPriceChange,
  SupplierPriceChangeLine,
  type SupplierPriceChangeMethod,
  SupplierPriceChangePreview,
  type SupplierPriceChangeSeen,
  SupplierPriceHistoryEntry,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { replaceBands } from "../estimating/priceHistory.ts";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { actorId } from "../shared/Actor.ts";

export interface SupplierPriceChangeInput {
  readonly supplierCode: string;
  readonly method: SupplierPriceChangeMethod;
  readonly value: number;
  readonly rounding: PriceIncreaseRounding;
  readonly gradeFilter?: string;
  readonly fluteCode?: string | null;
}

const Band = Schema.Struct({
  fromFt2: Schema.Number,
  toFt2: Schema.Number,
  pricePerMsf: Schema.Number,
});

const Material = Schema.Struct({
  supplierMaterialId: Schema.Int,
  grade: Schema.String,
  currencyCode: Schema.String,
  bands: Schema.Array(Band),
});

const ChangeRow = Schema.Struct({
  id: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  method: Schema.Literals(["pct", "amount"]),
  value: Schema.Number,
  rounding: Schema.Literals(["none", "nearest", "up", "down"]),
  gradeFilter: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  materials: Schema.Int,
  effectiveDate: IsoDate,
  appliedAt: Schema.NullOr(Schema.Date),
  problem: Schema.String,
});

const HistoryRow = Schema.Struct({
  id: Schema.Int,
  supplierMaterialId: Schema.NullOr(Schema.Int),
  supplierCode: Schema.String,
  grade: Schema.String,
  changeId: Schema.NullOr(Schema.Int),
  currencyCode: Schema.String,
  oldBands: Schema.Array(Band),
  newBands: Schema.Array(Band),
  reason: Schema.String,
  changedAt: Schema.Date,
  changedBy: Schema.NullOr(Schema.String),
});

/** The prices a preview showed, in one text whatever order they come in. */
const priceKey = (lines: ReadonlyArray<SupplierPriceChangeSeen>) =>
  lines
    .map(
      (l) =>
        `${l.supplierMaterialId}:${l.oldBands.map((b) => [b.fromFt2, b.toFt2, b.pricePerMsf].join("/")).join(",")}`,
    )
    .sort()
    .join(";");

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** A band's new price: the change, then the rounding to whole units (PCKs010's rounding). */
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
 * Changing a supplier's purchase prices together (OrderlineBOX PCKs010 Supplier Prices -
 * Global Change): every active supplier material in range gets its area price bands moved by
 * a % or an amount per MSF. The change and each material's old and new bands are kept. A change
 * dated ahead only waits; `applyDue` puts it in on its day, on the prices there are by then.
 */
export class SupplierPriceChangeRepo extends Context.Service<
  SupplierPriceChangeRepo,
  {
    readonly preview: (
      input: SupplierPriceChangeInput,
    ) => Effect.Effect<SupplierPriceChangePreview, NotFound | ValidationFailed>;
    readonly apply: (
      input: SupplierPriceChangeInput & {
        readonly reason: string;
        readonly seen?: ReadonlyArray<SupplierPriceChangeSeen>;
        readonly effectiveDate?: string;
      },
    ) => Effect.Effect<
      SupplierPriceChange,
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
    /** Drops a change still waiting for its day. */
    readonly cancel: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    /** Puts in the changes whose day is `day` or earlier; how many went in. */
    readonly applyDue: (day: string) => Effect.Effect<number>;
    readonly list: (query: {
      readonly supplierCode?: string;
    }) => Effect.Effect<ReadonlyArray<SupplierPriceChange>>;
    readonly history: (query: {
      readonly supplierMaterialId?: number;
      readonly supplierCode?: string;
      readonly changeId?: number;
    }) => Effect.Effect<ReadonlyArray<SupplierPriceHistoryEntry>>;
  }
>()("rl-one/price-changes/SupplierPriceChangeRepo") {
  static readonly layer = Layer.effect(
    SupplierPriceChangeRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeMaterials = decodeRows(Material);
      const decodeChanges = decodeRows(ChangeRow);
      const decodeHistory = decodeRows(HistoryRow);
      const decodeName = decodeRows(Schema.Struct({ name: Schema.String }));

      const supplierName = Effect.fn("SupplierPriceChangeRepo.supplierName")(function* (
        code: string,
      ) {
        const [row] = yield* decodeName(sql`SELECT name FROM suppliers WHERE code = ${code}`);
        if (!row) return yield* new NotFound({ entity: "Supplier", key: code });
        return row.name;
      });

      const linesOf = Effect.fn("SupplierPriceChangeRepo.linesOf")(function* (
        input: SupplierPriceChangeInput,
      ) {
        if (!Number.isFinite(input.value) || input.value === 0) {
          return yield* new ValidationFailed({ message: "Give the change: a % or an amount" });
        }
        if (input.method === "pct" && input.value <= -100) {
          return yield* new ValidationFailed({ message: "A % decrease must be under 100%" });
        }
        const filter = input.gradeFilter?.trim() ?? "";
        const flute = input.fluteCode?.trim() || null;
        const rows = yield* decodeMaterials(sql`
          SELECT sm.id AS "supplierMaterialId", m.grade, sm.currency_code AS "currencyCode",
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                            'pricePerMsf', b.price_per_msf::float8) ORDER BY b.band_no)
                   FROM supplier_material_price_bands b WHERE b.supplier_material_id = sm.id
                 ), '[]'::json) AS bands
          FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
          WHERE ${sql.and([
            sql`sm.supplier_code = ${input.supplierCode}`,
            sql`sm.active`,
            filter === "" ? sql`true` : sql`m.grade ILIKE ${containsPattern(filter)}`,
            flute === null ? sql`true` : sql`m.flute_code = ${flute}`,
          ])}
          ORDER BY m.grade
        `);
        const lines: Array<SupplierPriceChangeLine> = [];
        for (const row of rows) {
          if (row.bands.length === 0) continue;
          const newBands = row.bands.map((b) => ({
            ...b,
            pricePerMsf: changedPrice(b.pricePerMsf, input.method, input.value, input.rounding),
          }));
          const negative = newBands.find((b) => b.pricePerMsf < 0);
          if (negative) {
            return yield* new ValidationFailed({
              message: `${row.grade}: the change takes a price below zero`,
            });
          }
          lines.push(
            new SupplierPriceChangeLine({
              supplierMaterialId: row.supplierMaterialId,
              grade: row.grade,
              currencyCode: row.currencyCode,
              oldBands: row.bands,
              newBands,
            }),
          );
        }
        return lines;
      });

      const preview = Effect.fn("SupplierPriceChangeRepo.preview")(function* (
        input: SupplierPriceChangeInput,
      ) {
        const name = yield* supplierName(input.supplierCode);
        const lines = yield* linesOf(input);
        return new SupplierPriceChangePreview({
          supplierCode: input.supplierCode,
          supplierName: name,
          lines,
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
        input: SupplierPriceChangeInput & {
          readonly reason: string;
          readonly seen?: ReadonlyArray<SupplierPriceChangeSeen>;
          readonly effectiveDate?: string;
        },
      ) {
        const today = businessDate();
        const effectiveDate = input.effectiveDate ?? today;
        const waits = effectiveDate > today;
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* new ValidationFailed({ message: "Give the reason for the change" });
        }
        yield* supplierName(input.supplierCode);
        const by = yield* actorId;
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              // One change of a supplier's prices at a time, so the next one reads this one's.
              yield* sql`SELECT code FROM suppliers WHERE code = ${input.supplierCode} FOR UPDATE`;
              yield* sql`
                SELECT id FROM supplier_materials WHERE supplier_code = ${input.supplierCode}
                ORDER BY id FOR UPDATE
              `;
              const lines = yield* linesOf(input);
              if (input.seen !== undefined && priceKey(lines) !== priceKey(input.seen)) {
                return yield* new InvalidState({
                  entity: "Supplier",
                  key: input.supplierCode,
                  message:
                    "These prices have changed since your preview, so nothing was changed now",
                });
              }
              if (lines.length === 0) {
                return yield* new ValidationFailed({
                  message: "No priced supplier material is in the range",
                });
              }
              const [row] = yield* decodeRows(Schema.Struct({ id: Schema.Int }))(sql`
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
                  ...(waits ? { applied_at: null } : {}),
                })}
                RETURNING id
              `);
              const changeId = row!.id;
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
            }),
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
        const [change] = yield* decodeChanges(sql`${changeSelect} WHERE ch.id = ${id}`);
        return new SupplierPriceChange(change!);
      });

      const cancel = Effect.fn("SupplierPriceChangeRepo.cancel")(function* (id: number) {
        const gone = yield* sql`
          DELETE FROM supplier_price_changes WHERE id = ${id} AND applied_at IS NULL RETURNING id
        `.pipe(Effect.orDie);
        if (gone.length > 0) return;
        const [found] = yield* decodeChanges(sql`${changeSelect} WHERE ch.id = ${id}`);
        if (!found) return yield* new NotFound({ entity: "SupplierPriceChange", key: String(id) });
        return yield* new InvalidState({
          entity: "SupplierPriceChange",
          key: String(id),
          message: "These prices are already in: make a change the other way to put them back",
        });
      });

      const decodeWaiting = decodeRows(
        Schema.Struct({
          ...ChangeRow.mapFields(
            ({ id, supplierCode, method, value, rounding, gradeFilter, fluteCode, reason }) => ({
              id,
              supplierCode,
              method,
              value,
              rounding,
              gradeFilter,
              fluteCode,
              reason,
            }),
          ).fields,
          by: Schema.NullOr(Schema.String),
        }),
      );

      const applyDue = Effect.fn("SupplierPriceChangeRepo.applyDue")(
        function* (day: string) {
          const due = yield* decodeWaiting(sql`
            SELECT id, supplier_code AS "supplierCode", method, value::float8 AS value, rounding,
                   grade_filter AS "gradeFilter", flute_code AS "fluteCode", reason,
                   created_by AS by
            FROM supplier_price_changes
            WHERE applied_at IS NULL AND effective_date <= ${day}::date
            ORDER BY effective_date, id FOR UPDATE
          `);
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
              typeof lines === "string"
                ? lines
                : lines.length === 0
                  ? "No priced supplier material is in the range"
                  : null;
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
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const list = Effect.fn("SupplierPriceChangeRepo.list")(function* (query: {
        readonly supplierCode?: string;
      }) {
        const rows = yield* decodeChanges(sql`
          ${changeSelect}
          WHERE ${query.supplierCode === undefined ? sql`true` : sql`ch.supplier_code = ${query.supplierCode}`}
          ORDER BY ch.created_at DESC, ch.id DESC
          LIMIT 200
        `);
        return rows.map((r) => new SupplierPriceChange(r));
      });

      const history = Effect.fn("SupplierPriceChangeRepo.history")(function* (query: {
        readonly supplierMaterialId?: number;
        readonly supplierCode?: string;
        readonly changeId?: number;
      }) {
        const rows = yield* decodeHistory(sql`
          SELECT h.id, h.supplier_material_id AS "supplierMaterialId",
                 h.supplier_code AS "supplierCode", h.grade, h.change_id AS "changeId",
                 coalesce(sm.currency_code, su.currency_code, 'CAD') AS "currencyCode",
                 h.old_bands AS "oldBands", h.new_bands AS "newBands", h.reason,
                 h.changed_at AS "changedAt", said_by(u.name, h.via_ai) AS "changedBy"
          FROM supplier_material_price_history h
          LEFT JOIN supplier_materials sm ON sm.id = h.supplier_material_id
          LEFT JOIN suppliers su ON su.code = h.supplier_code
          LEFT JOIN auth_user u ON u.id = h.changed_by
          WHERE ${sql.and([
            query.supplierMaterialId === undefined
              ? sql`true`
              : sql`h.supplier_material_id = ${query.supplierMaterialId}`,
            query.supplierCode === undefined
              ? sql`true`
              : sql`h.supplier_code = ${query.supplierCode}`,
            query.changeId === undefined ? sql`true` : sql`h.change_id = ${query.changeId}`,
          ])}
          ORDER BY h.changed_at DESC, h.id DESC
          LIMIT 500
        `);
        return rows.map((r) => new SupplierPriceHistoryEntry(r));
      });

      return SupplierPriceChangeRepo.of({ preview, apply, cancel, applyDue, list, history });
    }),
  );
}
