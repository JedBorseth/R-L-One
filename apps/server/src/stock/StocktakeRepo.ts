import {
  type CurrentUser,
  InvalidState,
  IsoDate,
  NotFound,
  OpenStocktake,
  PalletAlreadyCounted,
  PartStocktake,
  Stocktake,
  StocktakeCount,
  StocktakeCountResult,
  StocktakeDetail,
  StocktakeImportResult,
  type StocktakeImportRow,
  StocktakeLine,
  StocktakeOverlap,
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
import type * as Statement from "effect/sql/Statement";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";

export interface CreateStocktakeInput {
  readonly description?: string;
  readonly scope: StocktakeScope;
  readonly locationCode?: string;
  readonly customerCode?: string;
  readonly linesPerSheet?: number;
  /** Leave out lines another open stocktake is counting, instead of refusing. */
  readonly leaveOutCounting?: boolean;
}

export interface RecordCountInput {
  readonly stocktakeId: number;
  readonly code?: string;
  readonly lineId?: number;
  readonly locationCode?: string;
  readonly quantity: number;
  /** A pallet already counted on this stocktake: replace its count or add to it. */
  readonly ifCounted?: "replace" | "add";
  /** The part is listed at another location, and was found at `locationCode` too. */
  readonly foundHere?: boolean;
  /** `quantity` is the line's whole count: refused when the line has a count. */
  readonly wholeLine?: boolean;
}

export interface ListCountsInput {
  readonly stocktakeId: number;
  readonly lineId?: number;
  readonly mine?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

type CountError =
  | NotFound
  | InvalidState
  | ValidationFailed
  | UnknownReference
  | PalletAlreadyCounted;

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
const decodeOpen = Schema.decodeUnknownEffect(Schema.Array(OpenStocktake));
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
      counted: Schema.NullOr(Schema.Number),
      countedOn: IsoDate,
    }),
  ),
);
const decodeMoves = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      lineId: Schema.Int,
      palletId: Schema.NullOr(Schema.Int),
      delta: Schema.Number,
      unitCost: Schema.Number,
      had: Schema.NullOr(Schema.Number),
      counted: Schema.NullOr(Schema.Number),
    }),
  ),
);
const decodeEarlierCounts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      quantity: Schema.Number,
      countedAt: Schema.Date,
      countedBy: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodeLineTotals = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      partNo: Schema.String,
      locationCode: Schema.String,
      counted: Schema.NullOr(Schema.Number),
    }),
  ),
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
      UnknownReference | ValidationFailed | StocktakeOverlap | NotFound,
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

      /**
       * What posting does to each pallet of line `l` counted at `total`: one row per pallet
       * changed, with its own cost. The figure on the screen and the posting both read this, so
       * they agree.
       *
       * A pallet counted by its number is set to that count. What was counted by part number
       * (or picked from the list) is the stock on the line's other pallets: a shortage empties
       * free pallets first, smallest first, rather than nibbling at every one; a surplus joins
       * the oldest free one, or a new pallet (`pallet_id` null) when there is none.
       */
      const movesOf = (total: Statement.Fragment) => sql`
        WITH tallied AS (
          SELECT pl.id, pl.quantity AS had, pl.unit_cost, sum(tc.quantity) AS counted
          FROM stocktake_counts tc
          JOIN pallets pl ON pl.id = tc.pallet_id AND pl.part_id = l.part_id
                         AND pl.location_code = l.location_code
          WHERE tc.line_id = l.id
          GROUP BY pl.id
        ),
        rest AS (
          SELECT pl.id, pl.quantity, pl.unit_cost, pl.works_order_no,
                 coalesce(sum(pl.quantity) OVER (
                   ORDER BY (pl.works_order_no IS NOT NULL), pl.quantity, pl.id
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS taken_first
          FROM pallets pl
          WHERE pl.part_id = l.part_id AND pl.location_code = l.location_code
            AND pl.quantity > 0 AND pl.id NOT IN (SELECT id FROM tallied)
        ),
        gap AS (
          SELECT ${total} - coalesce((SELECT sum(counted) FROM tallied), 0)
                 - coalesce((SELECT sum(quantity) FROM rest), 0) AS delta
        )
        SELECT t.id AS pallet_id, t.counted - t.had AS delta, t.unit_cost, t.had, t.counted
        FROM tallied t WHERE t.counted <> t.had
        UNION ALL
        SELECT r.id, -least(r.quantity, -g.delta - r.taken_first), r.unit_cost, NULL, NULL
        FROM rest r CROSS JOIN gap g WHERE -g.delta > r.taken_first
        UNION ALL
        SELECT f.id, g.delta,
               coalesce(f.unit_cost, nullif(l.unit_cost, 0),
                        (SELECT np.sheet_cost FROM parts np WHERE np.id = l.part_id)),
               NULL, NULL
        FROM gap g
        LEFT JOIN LATERAL (
          SELECT id, unit_cost FROM rest WHERE works_order_no IS NULL ORDER BY id LIMIT 1
        ) f ON true
        WHERE g.delta > 0
      `;

      /** Line `l`'s variance value: what posting moves, or moved, the stock value by. */
      const varianceValueOf = sql`
        CASE WHEN l.posted_value IS NOT NULL THEN l.posted_value
             WHEN s.status = 'counting' AND c.counted IS NOT NULL
               THEN (SELECT coalesce(round(sum(m.delta * m.unit_cost), 2), 0)
                     FROM (${movesOf(sql`c.counted`)}) m)
             ELSE round(v.variance * l.unit_cost, 2) END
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
                 sum(${varianceValueOf}) AS variance_value,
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
          SELECT sum(sc.quantity) AS counted, count(*) AS n, count(sc.pallet_id) AS by_pallet,
                 max(sc.counted_at) AS last_at,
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
               p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
               p.unit_code AS "unitCode", p.customer_code AS "customerCode",
               nullif(sv.customer_ref, '') AS "customerRef",
               l.location_code AS "locationCode", l.sheet_no AS "sheetNo",
               l.book_qty::float8 AS "bookQty",
               ${stockNow}::float8 AS "currentQty",
               c.counted::float8 AS "countedQty", coalesce(c.n, 0)::int AS counts,
               CASE WHEN s.status = 'counting' AND c.n = c.by_pallet THEN (
                 SELECT count(*) FROM pallets mp
                 WHERE mp.part_id = l.part_id AND mp.location_code = l.location_code
                   AND mp.quantity > 0
                   AND mp.id NOT IN (SELECT pallet_id FROM stocktake_counts WHERE line_id = l.id))
               ELSE 0 END::int AS "missedPallets",
               v.variance::float8 AS variance, l.unit_cost::float8 AS "unitCost",
               round(c.counted * l.unit_cost, 2)::float8 AS "countedValue",
               (${varianceValueOf})::float8 AS "varianceValue",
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

      /** Fails when a line's part and location is on another open stocktake. */
      const checkOverlap = (lineId: number) =>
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
            WHERE l.id = ${lineId}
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
          // A part and location is counted on one open stocktake at a time.
          const elsewhere = sql`
            FROM stocktake_lines l
            JOIN stocktake_lines o ON o.part_id = l.part_id AND o.location_code = l.location_code
                                  AND o.stocktake_id <> l.stocktake_id
            JOIN stocktakes os ON os.id = o.stocktake_id AND os.status = 'counting'
            WHERE l.stocktake_id = ${id}
          `;
          const open = yield* sql`
            SELECT os.id, os.description, count(*)::int AS lines ${elsewhere}
            GROUP BY os.id ORDER BY os.id
          `.pipe(Effect.flatMap(decodeOpen), Effect.orDie);
          if (open.length > 0) {
            const lines =
              yield* sql`SELECT id FROM stocktake_lines WHERE stocktake_id = ${id}`.pipe(
                Effect.orDie,
              );
            const taken = open.reduce((sum, o) => sum + o.lines, 0);
            // With nothing left to count there is no stocktake to freeze, asked to or not.
            if (!input.leaveOutCounting || taken >= lines.length) {
              return yield* new StocktakeOverlap({ lineCount: lines.length, open });
            }
            yield* sql`
              DELETE FROM stocktake_lines WHERE id IN (SELECT l.id ${elsewhere})
            `.pipe(Effect.orDie);
          }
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
          return yield* get(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * The line a count belongs to, and the pallet when it was counted by pallet number; adds a
       * line for stock found off the frozen list.
       */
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
          return { lineId: line.id, palletId: null };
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
        let palletId: number | null = null;
        if (!part) {
          const scanned = palletNumber(code);
          const [pallet] =
            scanned === undefined
              ? []
              : yield* sql`
                  SELECT part_id AS "partId", location_code AS "locationCode"
                  FROM pallets WHERE id = ${scanned}
                `.pipe(Effect.flatMap(decodePalletRefs), Effect.orDie);
          if (!pallet) return yield* new NotFound({ entity: "Part or pallet", key: code });
          [part] = yield* sql`
            SELECT id, part_no AS "partNo", kind, customer_code AS "customerCode"
            FROM parts WHERE id = ${pallet.partId}
          `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
          location = pallet.locationCode;
          palletId = scanned!;
        }
        const found = part!;
        if (location === undefined) {
          yield* references.check("locationCode", "location", input.locationCode);
          const lines = yield* sql`
            SELECT id, location_code AS "locationCode" FROM stocktake_lines
            WHERE stocktake_id = ${header.id} AND part_id = ${found.id}
            ORDER BY location_code
          `.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie);
          if (input.locationCode !== undefined) {
            location = input.locationCode;
            // Most often the wrong location was chosen. Counted there, the stock would be in both
            // places once the line it is really on is left as it is.
            if (
              header.locationCode === null &&
              lines.length > 0 &&
              !lines.some((l) => l.locationCode === input.locationCode) &&
              input.foundHere !== true
            ) {
              return yield* new ValidationFailed({
                message: `${found.partNo} is on the count list at ${lines.map((l) => l.locationCode).join(", ")}, not ${input.locationCode}: count it there, or on the count screen say it is at ${input.locationCode} too`,
              });
            }
          } else if (lines.length === 1) location = lines[0]!.locationCode;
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
        if (existing) return { lineId: existing.id, palletId };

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
        yield* checkOverlap(line!.id);
        return { lineId: line!.id, palletId };
      });

      /**
       * A pallet is counted once. A second count fails until the counter says whether it
       * replaces the first, which goes, or adds to it.
       */
      const checkPalletOnce = Effect.fn("StocktakeRepo.checkPalletOnce")(function* (
        stocktakeId: number,
        lineId: number,
        palletId: number,
        ifCounted: "replace" | "add" | undefined,
      ) {
        if (ifCounted === "add") return;
        // Two people counting the same pallet at once: the second waits for the first.
        yield* sql`SELECT id FROM pallets WHERE id = ${palletId} FOR UPDATE`.pipe(Effect.orDie);
        if (ifCounted === "replace") {
          yield* sql`
            DELETE FROM stocktake_counts sc USING stocktake_lines l
            WHERE l.id = sc.line_id AND l.stocktake_id = ${stocktakeId}
              AND sc.pallet_id = ${palletId}
          `.pipe(Effect.orDie);
          return;
        }
        const [earlier] = yield* sql`
          SELECT sum(sc.quantity)::float8 AS quantity, max(sc.counted_at) AS "countedAt",
                 (array_agg(said_by(u.name, sc.via_ai) ORDER BY sc.id DESC))[1] AS "countedBy"
          FROM stocktake_counts sc
          JOIN stocktake_lines l ON l.id = sc.line_id
          LEFT JOIN auth_user u ON u.id = sc.counted_by
          WHERE l.stocktake_id = ${stocktakeId} AND sc.pallet_id = ${palletId}
          HAVING count(*) > 0
        `.pipe(Effect.flatMap(decodeEarlierCounts), Effect.orDie);
        if (earlier) {
          const { partNo, locationCode } = yield* lineTotal(lineId);
          return yield* new PalletAlreadyCounted({ palletId, partNo, locationCode, ...earlier });
        }
      });

      const lineTotal = (lineId: number) =>
        sql`
          SELECT p.part_no AS "partNo", l.location_code AS "locationCode",
                 (SELECT sum(quantity) FROM stocktake_counts WHERE line_id = l.id)::float8 AS counted
          FROM stocktake_lines l JOIN parts p ON p.id = l.part_id WHERE l.id = ${lineId}
        `.pipe(
          Effect.flatMap(decodeLineTotals),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const checkLineUncounted = Effect.fn("StocktakeRepo.checkLineUncounted")(function* (
        lineId: number,
      ) {
        const { partNo, locationCode, counted } = yield* lineTotal(lineId);
        if (counted !== null) {
          return yield* new ValidationFailed({
            message: `${partNo} at ${locationCode} is already counted: ${counted}`,
          });
        }
      });

      const recordCount = Effect.fn("StocktakeRepo.recordCount")(
        function* (input: RecordCountInput) {
          const header = yield* lockHeader(input.stocktakeId, "share");
          const { lineId, palletId } = yield* resolveLine(header, input);
          const me = yield* actorId;
          if (palletId !== null)
            yield* checkPalletOnce(header.id, lineId, palletId, input.ifCounted);
          if (input.wholeLine) yield* checkLineUncounted(lineId);
          const [count] = yield* sql`
            INSERT INTO stocktake_counts ${sql.insert({
              line_id: lineId,
              pallet_id: palletId,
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
            ...(row.wholeLine ? { wholeLine: true } : {}),
          }).pipe(
            Effect.map(() => undefined),
            Effect.catch((error) =>
              Effect.succeed(
                error._tag === "NotFound"
                  ? `No part or pallet ${error.key}`
                  : error._tag === "UnknownReference"
                    ? `Unknown location ${error.value}`
                    : error._tag === "PalletAlreadyCounted"
                      ? `Pallet P${error.palletId} is already counted: ${error.quantity}`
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
          // The pallets posting may change, held as they are from here on.
          yield* sql`
            SELECT pl.id FROM pallets pl
            JOIN stocktake_lines l ON l.part_id = pl.part_id AND l.location_code = pl.location_code
            WHERE l.stocktake_id = ${id}
              AND (pl.quantity > 0
                   OR pl.id IN (SELECT pallet_id FROM stocktake_counts WHERE line_id = l.id))
            ORDER BY pl.id
            FOR UPDATE OF pl
          `.pipe(Effect.orDie);
          const lines = yield* sql`
            SELECT l.id, l.part_id AS "partId", l.location_code AS "locationCode",
                   p.part_no AS "partNo", l.book_qty::float8 AS "bookQty",
                   ${stockNow}::float8 AS "currentQty",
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
          const counted = zeroUncounted
            ? sql`true`
            : sql`EXISTS (SELECT 1 FROM stocktake_counts WHERE line_id = l.id)`;
          const lineMoves = movesOf(
            sql`coalesce((SELECT sum(quantity) FROM stocktake_counts WHERE line_id = l.id), 0)`,
          );
          const moves = yield* sql`
            SELECT l.id AS "lineId", m.pallet_id AS "palletId", m.delta::float8 AS delta,
                   m.unit_cost::float8 AS "unitCost", m.had::float8 AS had,
                   m.counted::float8 AS counted
            FROM stocktake_lines l CROSS JOIN LATERAL (${lineMoves}) m
            WHERE l.stocktake_id = ${id} AND ${counted}
            ORDER BY l.id, m.pallet_id
          `.pipe(Effect.flatMap(decodeMoves), Effect.orDie);
          // What the lines moved by, read from the same moves before they change the pallets.
          yield* sql`
            UPDATE stocktake_lines t SET posted_delta = x.delta, posted_value = x.value
            FROM (
              SELECT l.id, coalesce(sum(m.delta), 0) AS delta,
                     coalesce(round(sum(m.delta * m.unit_cost), 2), 0) AS value
              FROM stocktake_lines l LEFT JOIN LATERAL (${lineMoves}) m ON true
              WHERE l.stocktake_id = ${id} AND ${counted}
              GROUP BY l.id
            ) x
            WHERE t.id = x.id
          `.pipe(Effect.orDie);

          const byId = new Map(lines.map((line) => [line.id, line]));
          const noteFor = (move: (typeof moves)[number]) => {
            const line = byId.get(move.lineId)!;
            const total = line.counted ?? 0;
            const text =
              line.currentQty === line.bookQty
                ? `Counted ${total}, book ${line.bookQty}`
                : `Counted ${total}, stock ${line.currentQty} (book ${line.bookQty} when frozen)`;
            return {
              type: "stocktake" as const,
              movedOn: line.countedOn,
              reference: `Stocktake ${id}`,
              reasonText:
                move.counted === null
                  ? text
                  : `${text}; this pallet counted ${move.counted}, had ${move.had}`,
            };
          };
          const changed = moves.flatMap((move) =>
            move.palletId === null ? [] : [{ ...move, palletId: move.palletId }],
          );
          yield* ledger.changeMany(
            changed.map((move) => move.palletId),
            (_, index) => {
              const move = changed[index]!;
              return Effect.succeed(
                move.delta > 0
                  ? { ...noteFor(move), add: move.delta }
                  : { ...noteFor(move), take: -move.delta },
              );
            },
          );
          yield* ledger.receiveMany(
            moves
              .filter((move) => move.palletId === null)
              .map((move) => ({
                ...noteFor(move),
                partId: byId.get(move.lineId)!.partId,
                quantity: move.delta,
                unitCost: move.unitCost,
                locationCode: byId.get(move.lineId)!.locationCode,
                palletReference: `Stocktake ${id}`,
              })),
          );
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
