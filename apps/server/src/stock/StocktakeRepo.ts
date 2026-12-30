import {
  type CurrentUser,
  InvalidState,
  IsoDate,
  NotFound,
  PartStocktake,
  Stocktake,
  StocktakeCount,
  StocktakeCountResult,
  StocktakeDetail,
  StocktakeImportResult,
  type StocktakeImportRow,
  StocktakeLine,
  type StocktakeScope,
  type StocktakeStatus,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";

export interface CreateStocktakeInput {
  readonly description?: string;
  readonly scope: StocktakeScope;
  readonly locationCode?: string;
  readonly customerCode?: string;
  readonly linesPerSheet?: number;
}

export interface RecordCountInput {
  readonly stocktakeId: number;
  readonly code?: string;
  readonly lineId?: number;
  readonly locationCode?: string;
  readonly quantity: number;
}

export interface ListCountsInput {
  readonly stocktakeId: number;
  readonly lineId?: number;
  readonly mine?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

type CountError = NotFound | InvalidState | ValidationFailed | UnknownReference;

const decodeStocktakes = Schema.decodeUnknownEffect(Schema.Array(Stocktake));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(StocktakeLine));
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(StocktakeCount));
const decodePartStocktakes = Schema.decodeUnknownEffect(Schema.Array(PartStocktake));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeHeader = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      status: Schema.String,
      scope: Schema.String,
      locationCode: Schema.NullOr(Schema.String),
      customerCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodePartRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      partNo: Schema.String,
      kind: Schema.String,
      customerCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodePalletRefs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ partId: Schema.Int, locationCode: Schema.String })),
);
const decodeLineRefs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, locationCode: Schema.String })),
);
const decodeOverlaps = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      stocktakeId: Schema.Int,
      partNo: Schema.String,
      locationCode: Schema.String,
    }),
  ),
);
const decodePostLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      partId: Schema.Int,
      locationCode: Schema.String,
      partNo: Schema.String,
      bookQty: Schema.Number,
      currentQty: Schema.Number,
      unitCost: Schema.Number,
      sheetCost: Schema.Number,
      counted: Schema.NullOr(Schema.Number),
      countedOn: IsoDate,
    }),
  ),
);
const decodeQtyPallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number })),
);
const decodeCountState = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.String })),
);

const round2 = (n: number) => Math.round(n * 100) / 100;

const scopeLabels: Record<StocktakeScope, string> = {
  all: "Full stocktake",
  finished: "Finished parts stocktake",
  material: "Material stocktake",
};

/** A pallet number as scanned or typed: "1234", "P1234", "PAL 1234", "#1234". */
const palletNumber = (code: string): number | undefined => {
  const match = /^(?:P|PAL|PALLET)?\s*#?\s*(\d{1,9})$/i.exec(code);
  return match ? Number(match[1]) : undefined;
};

/**
 * Stocktakes: the frozen count list, the counts, and posting the variances through
 * `StockLedger` as `stocktake` movements.
 */
export class StocktakeRepo extends Context.Service<
  StocktakeRepo,
  {
    readonly list: (input: {
      readonly status?: StocktakeStatus;
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<Stocktake>>;
    readonly get: (id: number) => Effect.Effect<StocktakeDetail, NotFound>;
    readonly listForPart: (input: {
      readonly partId: number;
      readonly limit?: number;
      readonly offset?: number;
    }) => Effect.Effect<ReadonlyArray<PartStocktake>>;
    readonly create: (
      input: CreateStocktakeInput,
    ) => Effect.Effect<
      StocktakeDetail,
      UnknownReference | ValidationFailed | InvalidState | NotFound,
      CurrentUser
    >;
    readonly recordCount: (
      input: RecordCountInput,
    ) => Effect.Effect<StocktakeCountResult, CountError, CurrentUser>;
    readonly importCounts: (
      stocktakeId: number,
      rows: ReadonlyArray<StocktakeImportRow>,
    ) => Effect.Effect<StocktakeImportResult, NotFound | InvalidState, CurrentUser>;
    readonly listCounts: (
      input: ListCountsInput,
    ) => Effect.Effect<ReadonlyArray<StocktakeCount>, never, CurrentUser>;
    readonly deleteCount: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly post: (
      id: number,
      options: { readonly zeroUncounted: boolean; readonly confirmMoved: boolean },
    ) => Effect.Effect<StocktakeDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly cancel: (id: number) => Effect.Effect<StocktakeDetail, NotFound | InvalidState>;
  }
>()("rl-one/stock/StocktakeRepo") {
  static readonly layer = Layer.effect(
    StocktakeRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const ledger = yield* StockLedger;

      /** Stock now at line `l`'s part and location. */
      const stockNow = sql`
        coalesce((SELECT sum(pl.quantity) FROM pallets pl
                  WHERE pl.part_id = l.part_id AND pl.location_code = l.location_code
                    AND pl.quantity > 0), 0)
      `;
      /**
       * Line `l`'s variance on stocktake `s`, with its counted total `c.counted`: what posting
       * moves stock by while counting (counted − stock now), what it did once posted, and
       * counted − book on a cancelled stocktake.
       */
      const varianceOf = sql`
        CASE WHEN l.posted_delta IS NOT NULL THEN l.posted_delta
             WHEN s.status = 'counting' THEN c.counted - ${stockNow}
             ELSE c.counted - l.book_qty END
      `;

      const headerSelect = sql`
        SELECT s.id, s.description, s.scope, s.location_code AS "locationCode",
               s.customer_code AS "customerCode", s.status, s.frozen_at AS "frozenAt",
               cu.name AS "createdBy", s.posted_at AS "postedAt", pu.name AS "postedBy",
               a.line_count::int AS "lineCount", a.counted_lines::int AS "countedLines",
               a.variance_lines::int AS "varianceLines",
               coalesce(a.variance_value, 0)::float8 AS "varianceValue",
               coalesce(a.book_value, 0)::float8 AS "bookValue",
               coalesce(a.counted_value, 0)::float8 AS "countedValue",
               (SELECT count(DISTINCT sc.counted_by) FROM stocktake_counts sc
                JOIN stocktake_lines l2 ON l2.id = sc.line_id
                WHERE l2.stocktake_id = s.id)::int AS counters,
               a.sheets::int AS sheets, s.lines_per_sheet AS "linesPerSheet"
        FROM stocktakes s
        LEFT JOIN auth_user cu ON cu.id = s.created_by
        LEFT JOIN auth_user pu ON pu.id = s.posted_by
        CROSS JOIN LATERAL (
          SELECT count(*) AS line_count,
                 count(*) FILTER (WHERE c.counted IS NOT NULL) AS counted_lines,
                 count(*) FILTER (WHERE v.variance <> 0) AS variance_lines,
                 round(sum(coalesce(v.variance, 0) * l.unit_cost), 2) AS variance_value,
                 round(sum(l.book_qty * l.unit_cost), 2) AS book_value,
                 round(sum(c.counted * l.unit_cost), 2) AS counted_value,
                 coalesce(max(l.sheet_no), 0) AS sheets
          FROM stocktake_lines l
          LEFT JOIN LATERAL (
            SELECT sum(quantity) AS counted FROM stocktake_counts
            WHERE line_id = l.id HAVING count(*) > 0
          ) c ON true
          CROSS JOIN LATERAL (SELECT ${varianceOf} AS variance) v
          WHERE l.stocktake_id = s.id
        ) a
      `;

      /**
       * Joins line `l` (of stocktake `s`) to its counts `c` (total, how many, the last one and
       * who entered it; no row when nobody counted) and its variance `v`.
       */
      const countsJoin = sql`
        LEFT JOIN LATERAL (
          SELECT sum(sc.quantity) AS counted, count(*) AS n, max(sc.counted_at) AS last_at,
                 (SELECT said_by(u.name, s2.via_ai) FROM stocktake_counts s2
                  LEFT JOIN auth_user u ON u.id = s2.counted_by
                  WHERE s2.line_id = l.id ORDER BY s2.counted_at DESC, s2.id DESC LIMIT 1)
                   AS last_by
          FROM stocktake_counts sc WHERE sc.line_id = l.id HAVING count(*) > 0
        ) c ON true
        CROSS JOIN LATERAL (SELECT ${varianceOf} AS variance) v
      `;

      const lineSelect = sql`
        SELECT l.id, l.part_id AS "partId", p.part_no AS "partNo", p.kind, p.description,
               p.unit_code AS "unitCode", p.customer_code AS "customerCode",
               nullif(sv.customer_ref, '') AS "customerRef",
               l.location_code AS "locationCode", l.sheet_no AS "sheetNo",
               l.book_qty::float8 AS "bookQty",
               ${stockNow}::float8 AS "currentQty",
               c.counted::float8 AS "countedQty", coalesce(c.n, 0)::int AS counts,
               v.variance::float8 AS variance, l.unit_cost::float8 AS "unitCost",
               round(c.counted * l.unit_cost, 2)::float8 AS "countedValue",
               round(v.variance * l.unit_cost, 2)::float8 AS "varianceValue",
               c.last_at AS "lastCountedAt", c.last_by AS "lastCountedBy",
               l.added_during_count AS "addedDuringCount", l.posted_delta::float8 AS "postedDelta"
        FROM stocktake_lines l
        JOIN stocktakes s ON s.id = l.stocktake_id
        JOIN parts p ON p.id = l.part_id
        LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
        ${countsJoin}
      `;

      const countSelect = (me: string) => sql`
        SELECT sc.id, l.stocktake_id AS "stocktakeId", sc.line_id AS "lineId",
               p.part_no AS "partNo", l.location_code AS "locationCode",
               sc.quantity::float8 AS quantity, sc.scanned_code AS "scannedCode",
               said_by(u.name, sc.via_ai) AS "countedBy", coalesce(sc.counted_by = ${me}, false) AS mine,
               sc.counted_at AS "countedAt"
        FROM stocktake_counts sc
        JOIN stocktake_lines l ON l.id = sc.line_id
        JOIN parts p ON p.id = l.part_id
        LEFT JOIN auth_user u ON u.id = sc.counted_by
      `;

      const findLine = (lineId: number) =>
        sql`${lineSelect} WHERE l.id = ${lineId}`.pipe(
          Effect.flatMap(decodeLines),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const get = Effect.fn("StocktakeRepo.get")(function* (id: number) {
        const [header] = yield* sql`${headerSelect} WHERE s.id = ${id}`.pipe(
          Effect.flatMap(decodeStocktakes),
          Effect.orDie,
        );
        if (!header) return yield* new NotFound({ entity: "Stocktake", key: String(id) });
        const lines = yield* sql`
          ${lineSelect} WHERE l.stocktake_id = ${id}
          ORDER BY l.sheet_no NULLS LAST, l.location_code, p.part_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        return new StocktakeDetail({ ...header, lines });
      });

      const list = Effect.fn("StocktakeRepo.list")(function* (input: {
        readonly status?: StocktakeStatus;
        readonly limit?: number;
        readonly offset?: number;
      }) {
        return yield* sql`
          ${headerSelect}
          ${input.status ? sql`WHERE s.status = ${input.status}` : sql``}
          ORDER BY s.id DESC
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeStocktakes), Effect.orDie);
      });

      const listForPart = Effect.fn("StocktakeRepo.listForPart")(function* (input: {
        readonly partId: number;
        readonly limit?: number;
        readonly offset?: number;
      }) {
        return yield* sql`
          SELECT l.id AS "lineId", s.id AS "stocktakeId", s.description, s.status,
                 s.frozen_at AS "frozenAt", s.posted_at AS "postedAt", pu.name AS "postedBy",
                 l.location_code AS "locationCode", l.book_qty::float8 AS "bookQty",
                 c.counted::float8 AS "countedQty", v.variance::float8 AS variance,
                 c.last_at AS "lastCountedAt", c.last_by AS "lastCountedBy"
          FROM stocktake_lines l
          JOIN stocktakes s ON s.id = l.stocktake_id
          LEFT JOIN auth_user pu ON pu.id = s.posted_by
          ${countsJoin}
          WHERE l.part_id = ${input.partId}
          ORDER BY s.id DESC, l.location_code
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodePartStocktakes), Effect.orDie);
      });

      /** Lock a stocktake's header; `share` lets counts run side by side but waits for posting. */
      const lockHeader = (id: number, mode: "share" | "update") =>
        Effect.gen(function* () {
          const [header] = yield* (
            mode === "update"
              ? sql`SELECT id, status, scope, location_code AS "locationCode",
                           customer_code AS "customerCode"
                    FROM stocktakes WHERE id = ${id} FOR UPDATE`
              : sql`SELECT id, status, scope, location_code AS "locationCode",
                           customer_code AS "customerCode"
                    FROM stocktakes WHERE id = ${id} FOR SHARE`
          ).pipe(Effect.flatMap(decodeHeader), Effect.orDie);
          if (!header) return yield* new NotFound({ entity: "Stocktake", key: String(id) });
          if (header.status !== "counting") {
            return yield* new InvalidState({
              entity: "Stocktake",
              key: String(id),
              message: `Stocktake ${id} is ${header.status}`,
            });
          }
          return header;
        });

      /** Fails when a part and location of `stocktakeId` is on another open stocktake. */
      const checkOverlap = (stocktakeId: number, lineId?: number) =>
        Effect.gen(function* () {
          const [overlap] = yield* sql`
            SELECT o.stocktake_id AS "stocktakeId", p.part_no AS "partNo",
                   l.location_code AS "locationCode"
            FROM stocktake_lines l
            JOIN stocktake_lines o ON o.part_id = l.part_id
                                  AND o.location_code = l.location_code
                                  AND o.stocktake_id <> l.stocktake_id
            JOIN stocktakes os ON os.id = o.stocktake_id AND os.status = 'counting'
            JOIN parts p ON p.id = l.part_id
            WHERE l.stocktake_id = ${stocktakeId}
              ${lineId === undefined ? sql`` : sql`AND l.id = ${lineId}`}
            ORDER BY o.stocktake_id LIMIT 1
          `.pipe(Effect.flatMap(decodeOverlaps), Effect.orDie);
          if (overlap) {
            return yield* new InvalidState({
              entity: "Stocktake",
              key: String(overlap.stocktakeId),
              message: `${overlap.partNo} at ${overlap.locationCode} is already being counted on stocktake ${overlap.stocktakeId}`,
            });
          }
        });

      const create = Effect.fn("StocktakeRepo.create")(
        function* (input: CreateStocktakeInput) {
          yield* references.check("locationCode", "location", input.locationCode);
          if (input.customerCode !== undefined) {
            if (input.scope === "material") {
              return yield* new ValidationFailed({
                message:
                  "Material is shared stock: a customer can only be given for finished parts",
              });
            }
            const found =
              yield* sql`SELECT 1 FROM customers WHERE code = ${input.customerCode}`.pipe(
                Effect.orDie,
              );
            if (found.length === 0) {
              return yield* new NotFound({ entity: "Customer", key: input.customerCode });
            }
          }
          const createdBy = yield* actorId;
          const description = input.description?.trim() || scopeLabels[input.scope];
          const [row] = yield* sql`
            INSERT INTO stocktakes ${sql.insert({
              description,
              scope: input.scope,
              location_code: input.locationCode ?? null,
              customer_code: input.customerCode ?? null,
              lines_per_sheet: input.linesPerSheet ?? null,
              created_by: createdBy,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const id = row!.id;
          const where = [
            sql`pl.quantity > 0`,
            ...(input.scope === "finished" ? [sql`p.kind = 'finished'`] : []),
            ...(input.scope === "material" ? [sql`p.kind <> 'finished'`] : []),
            ...(input.locationCode ? [sql`pl.location_code = ${input.locationCode}`] : []),
            ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ];
          yield* sql`
            INSERT INTO stocktake_lines (stocktake_id, part_id, location_code, book_qty, unit_cost)
            SELECT ${id}, pl.part_id, pl.location_code, sum(pl.quantity),
                   round(sum(pl.quantity * pl.unit_cost) / sum(pl.quantity), 8)
            FROM pallets pl JOIN parts p ON p.id = pl.part_id
            WHERE ${sql.and(where)}
            GROUP BY pl.part_id, pl.location_code
          `.pipe(Effect.orDie);
          // Number the count sheets: each location starts a sheet, and a sheet takes at most
          // `linesPerSheet` lines in part number order.
          yield* sql`
            UPDATE stocktake_lines t SET sheet_no = o.sheet_no
            FROM (
              SELECT c.id, dense_rank() OVER (ORDER BY c.location_code, c.chunk) AS sheet_no
              FROM (
                SELECT l.id, l.location_code,
                       ${
                         input.linesPerSheet
                           ? sql`(row_number() OVER (PARTITION BY l.location_code
                                                    ORDER BY p.part_no, l.id) - 1)
                                 / ${input.linesPerSheet}`
                           : sql`0`
                       } AS chunk
                FROM stocktake_lines l JOIN parts p ON p.id = l.part_id
                WHERE l.stocktake_id = ${id}
              ) c
            ) o
            WHERE t.id = o.id
          `.pipe(Effect.orDie);
          yield* checkOverlap(id);
          return yield* get(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /** The line a count belongs to; adds one for stock found off the frozen list. */
      const resolveLine = Effect.fn("StocktakeRepo.resolveLine")(function* (
        header: {
          readonly id: number;
          readonly scope: string;
          readonly locationCode: string | null;
          readonly customerCode: string | null;
        },
        input: RecordCountInput,
      ) {
        if (input.lineId !== undefined) {
          const [line] = yield* sql`
            SELECT id, location_code AS "locationCode" FROM stocktake_lines
            WHERE id = ${input.lineId} AND stocktake_id = ${header.id}
          `.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie);
          if (!line)
            return yield* new NotFound({ entity: "StocktakeLine", key: String(input.lineId) });
          return line.id;
        }
        const code = input.code?.trim() ?? "";
        if (code === "") {
          return yield* new ValidationFailed({ message: "Scan or type a part or pallet number" });
        }
        let [part] = yield* sql`
          SELECT id, part_no AS "partNo", kind, customer_code AS "customerCode"
          FROM parts WHERE upper(part_no) = upper(${code})
        `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
        let location: string | undefined;
        if (!part) {
          const palletId = palletNumber(code);
          const [pallet] =
            palletId === undefined
              ? []
              : yield* sql`
                  SELECT part_id AS "partId", location_code AS "locationCode"
                  FROM pallets WHERE id = ${palletId}
                `.pipe(Effect.flatMap(decodePalletRefs), Effect.orDie);
          if (!pallet) return yield* new NotFound({ entity: "Part or pallet", key: code });
          [part] = yield* sql`
            SELECT id, part_no AS "partNo", kind, customer_code AS "customerCode"
            FROM parts WHERE id = ${pallet.partId}
          `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
          location = pallet.locationCode;
        }
        const found = part!;
        if (location === undefined) {
          yield* references.check("locationCode", "location", input.locationCode);
          const lines = yield* sql`
            SELECT id, location_code AS "locationCode" FROM stocktake_lines
            WHERE stocktake_id = ${header.id} AND part_id = ${found.id}
            ORDER BY location_code
          `.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie);
          if (input.locationCode !== undefined) location = input.locationCode;
          else if (lines.length === 1) location = lines[0]!.locationCode;
          else if (lines.length > 1) {
            return yield* new ValidationFailed({
              message: `${found.partNo} is counted at ${lines.map((l) => l.locationCode).join(", ")}: choose the location you are counting`,
            });
          } else location = header.locationCode ?? "WHSE";
        }
        const [existing] = yield* sql`
          SELECT id, location_code AS "locationCode" FROM stocktake_lines
          WHERE stocktake_id = ${header.id} AND part_id = ${found.id}
            AND location_code = ${location}
        `.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie);
        if (existing) return existing.id;

        const outOfScope =
          header.scope === "finished" && found.kind !== "finished"
            ? "it is material, and this stocktake counts finished parts"
            : header.scope === "material" && found.kind === "finished"
              ? "it is a finished part, and this stocktake counts material"
              : header.customerCode !== null && found.customerCode !== header.customerCode
                ? `it is not ${header.customerCode}'s stock`
                : header.locationCode !== null && location !== header.locationCode
                  ? `it is at ${location}, and this stocktake counts ${header.locationCode}`
                  : undefined;
        if (outOfScope) {
          return yield* new ValidationFailed({
            message: `${found.partNo} is not on this stocktake: ${outOfScope}`,
          });
        }
        const [line] = yield* sql`
          INSERT INTO stocktake_lines (stocktake_id, part_id, location_code, book_qty, unit_cost,
                                       added_during_count)
          SELECT ${header.id}, p.id, ${location}, 0,
                 coalesce((SELECT round(sum(pl.quantity * pl.unit_cost) / sum(pl.quantity), 8)
                           FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0),
                          p.sheet_cost),
                 true
          FROM parts p WHERE p.id = ${found.id}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        yield* checkOverlap(header.id, line!.id);
        return line!.id;
      });

      const recordCount = Effect.fn("StocktakeRepo.recordCount")(
        function* (input: RecordCountInput) {
          const header = yield* lockHeader(input.stocktakeId, "share");
          const lineId = yield* resolveLine(header, input);
          const me = yield* actorId;
          const [count] = yield* sql`
            INSERT INTO stocktake_counts ${sql.insert({
              line_id: lineId,
              quantity: input.quantity,
              scanned_code: input.lineId === undefined ? (input.code?.trim() ?? "") : "",
              counted_by: me,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const [saved] = yield* sql`${countSelect(me)} WHERE sc.id = ${count!.id}`.pipe(
            Effect.flatMap(decodeCounts),
            Effect.orDie,
          );
          return new StocktakeCountResult({ line: yield* findLine(lineId), count: saved! });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const importCounts = Effect.fn("StocktakeRepo.importCounts")(function* (
        stocktakeId: number,
        rows: ReadonlyArray<StocktakeImportRow>,
      ) {
        yield* lockHeader(stocktakeId, "share").pipe(sql.withTransaction, Effect.orDie);
        let recorded = 0;
        const rejected: Array<{ row: number; code: string; message: string }> = [];
        for (const [index, row] of rows.entries()) {
          const result = yield* recordCount({
            stocktakeId,
            code: row.code,
            quantity: row.quantity,
            ...(row.locationCode ? { locationCode: row.locationCode } : {}),
          }).pipe(
            Effect.map(() => undefined),
            Effect.catch((error) =>
              Effect.succeed(
                error._tag === "NotFound"
                  ? `No part or pallet ${error.key}`
                  : error._tag === "UnknownReference"
                    ? `Unknown location ${error.value}`
                    : error.message,
              ),
            ),
          );
          if (result === undefined) recorded += 1;
          else rejected.push({ row: index + 1, code: row.code, message: result });
        }
        return new StocktakeImportResult({ recorded, rejected });
      });

      const listCounts = Effect.fn("StocktakeRepo.listCounts")(function* (input: ListCountsInput) {
        const me = yield* actorId;
        const where = [
          sql`l.stocktake_id = ${input.stocktakeId}`,
          ...(input.lineId ? [sql`sc.line_id = ${input.lineId}`] : []),
          ...(input.mine ? [sql`sc.counted_by = ${me}`] : []),
        ];
        return yield* sql`
          ${countSelect(me)} WHERE ${sql.and(where)}
          ORDER BY sc.counted_at DESC, sc.id DESC
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
      });

      const deleteCount = Effect.fn("StocktakeRepo.deleteCount")(
        function* (id: number) {
          const [count] = yield* sql`
            SELECT sc.id, s.status FROM stocktake_counts sc
            JOIN stocktake_lines l ON l.id = sc.line_id
            JOIN stocktakes s ON s.id = l.stocktake_id
            WHERE sc.id = ${id}
            FOR UPDATE OF sc
          `.pipe(Effect.flatMap(decodeCountState), Effect.orDie);
          if (!count) return yield* new NotFound({ entity: "StocktakeCount", key: String(id) });
          if (count.status !== "counting") {
            return yield* new InvalidState({
              entity: "StocktakeCount",
              key: String(id),
              message: `The stocktake is ${count.status}; its counts can no longer change`,
            });
          }
          yield* sql`DELETE FROM stocktake_counts WHERE id = ${id}`.pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const post = Effect.fn("StocktakeRepo.post")(
        function* (
          id: number,
          options: { readonly zeroUncounted: boolean; readonly confirmMoved: boolean },
        ) {
          const { zeroUncounted, confirmMoved } = options;
          yield* lockHeader(id, "update");
          const lines = yield* sql`
            SELECT l.id, l.part_id AS "partId", l.location_code AS "locationCode",
                   p.part_no AS "partNo", l.book_qty::float8 AS "bookQty",
                   ${stockNow}::float8 AS "currentQty", l.unit_cost::float8 AS "unitCost",
                   p.sheet_cost::float8 AS "sheetCost",
                   (SELECT sum(quantity) FROM stocktake_counts WHERE line_id = l.id)::float8
                     AS counted,
                   -- The adjustment is dated the day the line was counted; a line not counted,
                   -- the last day of the count.
                   coalesce(
                     (SELECT max(counted_at) FROM stocktake_counts WHERE line_id = l.id),
                     (SELECT max(sc.counted_at) FROM stocktake_counts sc
                      JOIN stocktake_lines sl ON sl.id = sc.line_id WHERE sl.stocktake_id = ${id}),
                     now())::date::text AS "countedOn"
            FROM stocktake_lines l JOIN parts p ON p.id = l.part_id
            WHERE l.stocktake_id = ${id}
            ORDER BY l.id
          `.pipe(Effect.flatMap(decodePostLines), Effect.orDie);
          if (!zeroUncounted && lines.every((line) => line.counted === null)) {
            return yield* new ValidationFailed({ message: "Nothing has been counted yet" });
          }
          // Counts post against stock as it is now. Where stock moved since the list was
          // frozen, a count taken before the movement would undo it, so those lines wait
          // for the supervisor to confirm they were counted (or recounted) after it.
          const toPost = lines.filter((line) => line.counted !== null || zeroUncounted);
          const moved = toPost.filter((line) => round2(line.currentQty - line.bookQty) !== 0);
          if (moved.length > 0 && !confirmMoved) {
            const named = moved
              .slice(0, 5)
              .map((line) => `${line.partNo} at ${line.locationCode}`)
              .join(", ");
            return yield* new InvalidState({
              entity: "Stocktake",
              key: String(id),
              message:
                `Stock moved since the list was frozen on ${moved.length} ` +
                `${moved.length === 1 ? "line" : "lines"} (${named}${moved.length > 5 ? ", …" : ""}): ` +
                "recount them, then confirm the moved lines to post",
            });
          }
          const posted: Array<{ readonly id: number; readonly applied: number }> = [];
          for (const line of toPost) {
            const counted = line.counted ?? 0;
            const delta = round2(counted - line.currentQty);
            const note = {
              movedOn: line.countedOn,
              reference: `Stocktake ${id}`,
              reasonText:
                line.currentQty === line.bookQty
                  ? `Counted ${counted}, book ${line.bookQty}`
                  : `Counted ${counted}, stock ${line.currentQty} (book ${line.bookQty} when frozen)`,
            };
            let applied = 0;
            if (delta > 0) {
              const [pallet] = yield* sql`
                SELECT id, quantity::float8 AS quantity FROM pallets
                WHERE part_id = ${line.partId} AND location_code = ${line.locationCode}
                  AND quantity > 0 AND works_order_no IS NULL
                ORDER BY id LIMIT 1
              `.pipe(Effect.flatMap(decodeQtyPallets), Effect.orDie);
              if (pallet) {
                yield* ledger.addToPallet({
                  ...note,
                  type: "stocktake",
                  palletId: pallet.id,
                  quantity: delta,
                });
              } else {
                yield* ledger.receive({
                  ...note,
                  type: "stocktake",
                  partId: line.partId,
                  quantity: delta,
                  unitCost: line.unitCost > 0 ? line.unitCost : line.sheetCost,
                  locationCode: line.locationCode,
                  palletReference: `Stocktake ${id}`,
                });
              }
              applied = delta;
            } else if (delta < 0) {
              // Free pallets first, smallest first, so short stock empties pallets rather
              // than nibbling at every one.
              const pallets = yield* sql`
                SELECT id, quantity::float8 AS quantity FROM pallets
                WHERE part_id = ${line.partId} AND location_code = ${line.locationCode}
                  AND quantity > 0
                ORDER BY (works_order_no IS NOT NULL), quantity, id
                FOR UPDATE
              `.pipe(Effect.flatMap(decodeQtyPallets), Effect.orDie);
              let remaining = -delta;
              for (const pallet of pallets) {
                if (remaining <= 0) break;
                const take = round2(Math.min(remaining, pallet.quantity));
                yield* ledger.take({
                  ...note,
                  type: "stocktake",
                  palletId: pallet.id,
                  quantity: take,
                });
                remaining = round2(remaining - take);
              }
              applied = round2(delta + remaining);
            }
            posted.push({ id: line.id, applied });
          }
          if (posted.length > 0) {
            // As strings: the client refuses an array that mixes whole and decimal numbers.
            yield* sql`
              UPDATE stocktake_lines l SET posted_delta = x.applied
              FROM unnest(${posted.map((p) => p.id)}::int[],
                          ${posted.map((p) => String(p.applied))}::numeric[]) AS x(id, applied)
              WHERE l.id = x.id
            `.pipe(Effect.orDie);
          }
          const postedBy = yield* actorId;
          yield* sql`
            UPDATE stocktakes SET status = 'posted', posted_at = now(), posted_by = ${postedBy}
            WHERE id = ${id}
          `.pipe(Effect.orDie);
          return yield* get(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTags({ SqlError: Effect.die, InsufficientStock: Effect.die }),
      );

      const cancel = Effect.fn("StocktakeRepo.cancel")(
        function* (id: number) {
          yield* lockHeader(id, "update");
          yield* sql`UPDATE stocktakes SET status = 'cancelled' WHERE id = ${id}`.pipe(
            Effect.orDie,
          );
          return yield* get(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return StocktakeRepo.of({
        list,
        get,
        listForPart,
        create,
        recordCount,
        importCounts,
        listCounts,
        deleteCount,
        post,
        cancel,
      });
    }),
  );
}
