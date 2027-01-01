import {
  AlreadyCounted,
  type CountedImportRow,
  type CurrentUser,
  EarlierCount,
  InvalidState,
  IsoDate,
  NotFound,
  OpenStocktake,
  PalletElsewhere,
  PartStocktake,
  StockPartKind,
  Stocktake,
  StocktakeCount,
  StocktakeCountResult,
  StocktakeDetail,
  StocktakeImportResult,
  type StocktakeImportRow,
  StocktakeLine,
  StocktakeOverlap,
  StocktakePallet,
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
import { holdsPart } from "../shared/customerLocations.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { partPieceText, requireWhole } from "../shared/wholePieces.ts";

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
  /** It has a count already: replace the earlier ones or add to them. */
  readonly ifCounted?: "replace" | "add";
  /** The earlier counts `ifCounted` was answered about. */
  readonly countsSeen?: ReadonlyArray<number>;
  /** The part is listed at another location, and was found at `locationCode` too. */
  readonly foundHere?: boolean;
  /** Where the counter is, and what to do with a pallet the books have in another location. */
  readonly elsewhere?: { readonly at: string; readonly act: "ask" | "move" | "leave" };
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
  | AlreadyCounted
  | PalletElsewhere;

/** What became of one count: where it went, or why it wasn't taken. */
type Entered =
  | { readonly lineId: number; readonly error?: undefined }
  | { readonly error: CountError; readonly sameRow: boolean };

export interface PostStocktakeInput {
  readonly zeroUncounted?: boolean;
  /** The lines moved since they were counted whose count stands, each with the stock looked at. */
  readonly confirmMoved?: ReadonlyArray<{ readonly lineId: number; readonly currentQty: number }>;
}

const decodeStocktakes = Schema.decodeUnknownEffect(Schema.Array(Stocktake));
const decodeLineRows = Schema.decodeUnknownEffect(Schema.Array(StocktakeLine));
/** `lineSelect`'s rows, with what moved since the count put together. */
const decodeLines = (rows: ReadonlyArray<object>) =>
  decodeLineRows(
    (rows as ReadonlyArray<{ movedBefore: number | null; movedAt: Date | null }>).map(
      ({ movedBefore, movedAt, ...line }) => ({
        ...line,
        movedSince: movedAt === null ? null : { before: movedBefore, at: movedAt },
      }),
    ),
  );
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(StocktakeCount));
const decodePartStocktakes = Schema.decodeUnknownEffect(Schema.Array(PartStocktake));
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(StocktakePallet));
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
const placedPart = {
  /** The count's place in what was sent. */
  n: Schema.Int,
  partId: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
};
const decodePlacedParts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct(placedPart)));
const decodeFoundPallets = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      locationCode: Schema.String,
      quantity: Schema.Number,
      partNo: Schema.String,
      kind: Schema.String,
      customerCode: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodePlacedPallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...placedPart, palletId: Schema.Int, locationCode: Schema.String })),
);
const decodeLineRefs = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, partId: Schema.Int, locationCode: Schema.String })),
);
const decodeOpen = Schema.decodeUnknownEffect(Schema.Array(OpenStocktake));
const decodeOverlaps = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      lineId: Schema.Int,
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
      moved: Schema.Boolean,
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
const decodeLineParts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, kind: StockPartKind, partNo: Schema.String })),
);
const decodeEarlierCounts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...EarlierCount.fields,
      lineId: Schema.Int,
      scannedCode: Schema.String,
      partNo: Schema.String,
      locationCode: Schema.String,
    }),
  ),
);
const decodeCountState = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      status: Schema.String,
      kind: StockPartKind,
      partNo: Schema.String,
    }),
  ),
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
    readonly pallets: (id: number) => Effect.Effect<ReadonlyArray<StocktakePallet>>;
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
      ifCounted?: "replace" | "add",
    ) => Effect.Effect<StocktakeImportResult, NotFound | InvalidState, CurrentUser>;
    readonly listCounts: (
      input: ListCountsInput,
    ) => Effect.Effect<ReadonlyArray<StocktakeCount>, never, CurrentUser>;
    readonly changeCount: (
      id: number,
      quantity: number,
    ) => Effect.Effect<StocktakeCount, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly deleteCount: (id: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly post: (
      id: number,
      options: PostStocktakeInput,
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

      /**
       * Joins line `l` (of stocktake `s`) to `mv`, the stock moved here since it was counted: after
       * its first count, or after the freeze when nobody has counted it. A count is of the stock
       * there when it was made, so posting it later undoes such a movement. `moved` is false when
       * what moved came to nothing, unless it changed a pallet of a line counted by pallet.
       */
      const movedJoin = sql`
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(x.net), 0) AS net, max(x.at) FILTER (WHERE x.net <> 0) AS at,
                 coalesce(sum(x.net), 0) <> 0
                 OR (count(*) FILTER (WHERE x.net <> 0) > 0
                     AND EXISTS (SELECT 1 FROM stocktake_counts bp
                                 WHERE bp.line_id = l.id AND bp.pallet_id IS NOT NULL)) AS moved
          FROM (
            SELECT sum(m.quantity_delta) AS net, max(m.occurred_at) AS at
            FROM stock_movements m
            WHERE m.part_id = l.part_id AND m.location_code = l.location_code
              AND m.occurred_at > coalesce(
                    -- A pallet counted by its number is right from its own count on: one moved
                    -- here and then counted has not moved since.
                    (SELECT min(counted_at) FROM stocktake_counts
                     WHERE line_id = l.id AND pallet_id = m.pallet_id),
                    (SELECT min(counted_at) FROM stocktake_counts WHERE line_id = l.id),
                    s.frozen_at)
            GROUP BY m.pallet_id
          ) x
        ) mv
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
               cust.name AS "customerName", nullif(sv.customer_ref, '') AS "customerRef",
               l.location_code AS "locationCode", l.sheet_no AS "sheetNo",
               l.book_qty::float8 AS "bookQty",
               ${stockNow}::float8 AS "currentQty",
               CASE WHEN s.status = 'counting' AND mv.moved
                    THEN (${stockNow} - mv.net)::float8 END AS "movedBefore",
               CASE WHEN s.status = 'counting' AND mv.moved THEN mv.at END AS "movedAt",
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
        LEFT JOIN customers cust ON cust.code = p.customer_code
        LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
        ${countsJoin}
        ${movedJoin}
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

      const pallets = Effect.fn("StocktakeRepo.pallets")(function* (id: number) {
        return yield* sql`
          SELECT l.id AS "lineId", pl.id AS "palletId", pl.quantity::float8 AS quantity
          FROM stocktake_lines l
          JOIN pallets pl ON pl.part_id = l.part_id AND pl.location_code = l.location_code
                         AND pl.quantity > 0
          WHERE l.stocktake_id = ${id}
          ORDER BY pl.id
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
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
          // A place the books have as empty is still counted, for what may be found there.
          if (!input.locationCode) {
            const [listed] = yield* sql`
              SELECT stocktake_id AS id FROM stocktake_lines WHERE stocktake_id = ${id} LIMIT 1
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (!listed) {
              return yield* new ValidationFailed({
                message: input.customerCode
                  ? `Customer ${input.customerCode} has no stock on the books, so there is nothing to count`
                  : "There is no such stock on the books, so there is nothing to count",
              });
            }
          }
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
       * Takes counts, each onto its line: one typed on the count screen, or a file of them. Says
       * for each where it went, or why it wasn't taken, in the order given; it fails only for the
       * whole stocktake (no such one, or it is over).
       *
       * Stock that has a count is not counted again without asking (`AlreadyCounted`): the same
       * pallet; by part number, anything counted on the line; by pallet, what was counted by part
       * number. The lines are locked first, so of two people counting one item at the same moment
       * the second sees the first one's count and is asked too. Only counts from before are asked
       * about: a file's own rows for one part are several stacks.
       */
      const enter = Effect.fn("StocktakeRepo.enter")(function* (
        stocktakeId: number,
        inputs: ReadonlyArray<Omit<RecordCountInput, "stocktakeId">>,
      ) {
        const header = yield* lockHeader(stocktakeId, "share");
        const me = yield* actorId;
        const codes = inputs.flatMap((input, n) =>
          input.lineId === undefined && input.code !== undefined && input.code.trim() !== ""
            ? [{ n, code: input.code.trim() }]
            : [],
        );
        const parts = yield* sql`
          SELECT i.n, p.id AS "partId", p.part_no AS "partNo", p.kind,
                 p.customer_code AS "customerCode"
          FROM json_to_recordset(${JSON.stringify(codes)}::json) AS i(n int, code text)
          JOIN parts p ON upper(p.part_no) = upper(i.code)
        `.pipe(Effect.flatMap(decodePlacedParts), Effect.orDie);
        const partOf = new Map(parts.map((part) => [part.n, part]));
        const numbers = codes.flatMap(({ n, code }) => {
          const id = partOf.has(n) ? undefined : palletNumber(code);
          return id === undefined ? [] : [{ n, id }];
        });
        const pallets =
          numbers.length === 0
            ? []
            : yield* sql`
                SELECT i.n, pl.id AS "palletId", pl.location_code AS "locationCode",
                       p.id AS "partId", p.part_no AS "partNo", p.kind,
                       p.customer_code AS "customerCode"
                FROM json_to_recordset(${JSON.stringify(numbers)}::json) AS i(n int, id bigint)
                JOIN pallets pl ON pl.id = i.id
                JOIN parts p ON p.id = pl.part_id
              `.pipe(Effect.flatMap(decodePlacedPallets), Effect.orDie);
        const palletOf = new Map(pallets.map((pallet) => [pallet.n, pallet]));

        const partIds = [...new Set([...parts, ...pallets].map((part) => part.partId))];
        const picked = inputs.flatMap(({ lineId }) => (lineId === undefined ? [] : [lineId]));
        const listed = sql`
          SELECT id, part_id AS "partId", location_code AS "locationCode" FROM stocktake_lines
          WHERE stocktake_id = ${header.id}
            AND (id IN (SELECT value::int
                        FROM json_array_elements_text(${JSON.stringify(picked)}::json))
                 OR part_id IN (SELECT value::int
                                FROM json_array_elements_text(${JSON.stringify(partIds)}::json)))
          ORDER BY location_code
        `;
        const lines = yield* listed.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie);
        const badLocations = new Map<string, UnknownReference>();
        for (const code of new Set(inputs.map((input) => input.locationCode))) {
          if (code === undefined) continue;
          yield* references
            .check("locationCode", "location", code)
            .pipe(Effect.catch((error) => Effect.sync(() => badLocations.set(code, error))));
        }

        /** The line a count belongs to, or the part and location to add a line for. */
        const placeOf = (input: Omit<RecordCountInput, "stocktakeId">, n: number) => {
          if (input.lineId !== undefined) {
            const line = lines.find((l) => l.id === input.lineId);
            return line
              ? { partId: line.partId, locationCode: line.locationCode, palletId: null }
              : new NotFound({ entity: "StocktakeLine", key: String(input.lineId) });
          }
          const code = input.code?.trim() ?? "";
          if (code === "") {
            return new ValidationFailed({ message: "Scan or type a part or pallet number" });
          }
          const pallet = palletOf.get(n);
          const found = partOf.get(n) ?? pallet;
          if (!found) return new NotFound({ entity: "Part or pallet", key: code });
          let location = pallet?.locationCode;
          const at = lines.filter((l) => l.partId === found.partId);
          if (location === undefined) {
            const where = at.map((l) => l.locationCode).join(", ");
            if (input.locationCode !== undefined) {
              const unknown = badLocations.get(input.locationCode);
              if (unknown) return unknown;
              location = input.locationCode;
              // Most often the wrong location was chosen. Counted there, the stock would be in
              // both places once the line it is really on is left as it is.
              if (
                header.locationCode === null &&
                at.length > 0 &&
                !at.some((l) => l.locationCode === location) &&
                input.foundHere !== true
              ) {
                return new ValidationFailed({
                  message: `${found.partNo} is on the count list at ${where}, not ${location}: count it there, or on the count screen say it is at ${location} too`,
                });
              }
            } else if (at.length === 1) location = at[0]!.locationCode;
            else if (at.length > 1) {
              return new ValidationFailed({
                message: `${found.partNo} is counted at ${where}: choose the location you are counting`,
              });
            } else location = header.locationCode ?? "WHSE";
          }
          const place = {
            partId: found.partId,
            locationCode: location,
            palletId: pallet?.palletId ?? null,
          };
          if (at.some((l) => l.locationCode === location)) return place;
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
          return outOfScope
            ? new ValidationFailed({
                message: `${found.partNo} is not on this stocktake: ${outOfScope}`,
              })
            : place;
        };
        const places = inputs.map(placeOf);

        const keyOf = (l: { readonly partId: number; readonly locationCode: string }) =>
          `${l.partId}\n${l.locationCode}`;
        const lineAt = new Map(lines.map((l) => [keyOf(l), l.id]));
        // Stock found off the frozen list gets a line. Two people finding it at once: the second
        // waits here, and takes the first one's line. In one order, so two files never deadlock.
        const missing = new Map(
          places.flatMap((place) =>
            "_tag" in place || lineAt.has(keyOf(place)) ? [] : [[keyOf(place), place] as const],
          ),
        );
        const overlaps = new Map<number, InvalidState>();
        let added: ReadonlyArray<number> = [];
        if (missing.size > 0) {
          const scanned = new Map(
            places.flatMap((place) =>
              "_tag" in place || place.palletId === null
                ? []
                : [[keyOf(place), place.palletId] as const],
            ),
          );
          const rows = [...missing.values()].map((place) => ({
            part_id: place.partId,
            location_code: place.locationCode,
            pallet_id: scanned.get(keyOf(place)) ?? null,
          }));
          added = (yield* sql`
            INSERT INTO stocktake_lines (stocktake_id, part_id, location_code, book_qty, unit_cost,
                                         added_during_count)
            SELECT ${header.id}, p.id, i.location_code, 0,
                   coalesce(nullif((SELECT round(sum(pl.quantity * pl.unit_cost) / sum(pl.quantity), 8)
                                    FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0), 0),
                            nullif(p.sheet_cost, 0),
                            -- A pallet the books have as empty: posting fills it at its own cost.
                            (SELECT ep.unit_cost FROM pallets ep WHERE ep.id = i.pallet_id),
                            0),
                   true
            FROM json_to_recordset(${JSON.stringify(rows)}::json)
                   AS i(part_id int, location_code text, pallet_id int)
            JOIN parts p ON p.id = i.part_id
            ORDER BY p.id, i.location_code
            ON CONFLICT DO NOTHING
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie)).map((row) => row.id);
          for (const l of yield* listed.pipe(Effect.flatMap(decodeLineRefs), Effect.orDie)) {
            lineAt.set(keyOf(l), l.id);
          }
          if (added.length > 0) {
            // A part and location is counted on one open stocktake at a time.
            const taken = yield* sql`
              SELECT DISTINCT ON (l.id) l.id AS "lineId", o.stocktake_id AS "stocktakeId",
                     p.part_no AS "partNo", l.location_code AS "locationCode"
              FROM stocktake_lines l
              JOIN stocktake_lines o ON o.part_id = l.part_id
                                    AND o.location_code = l.location_code
                                    AND o.stocktake_id <> l.stocktake_id
              JOIN stocktakes os ON os.id = o.stocktake_id AND os.status = 'counting'
              JOIN parts p ON p.id = l.part_id
              WHERE l.id IN ${sql.in(added)}
              ORDER BY l.id, o.stocktake_id
            `.pipe(Effect.flatMap(decodeOverlaps), Effect.orDie);
            for (const overlap of taken) {
              overlaps.set(
                overlap.lineId,
                new InvalidState({
                  entity: "Stocktake",
                  key: String(overlap.stocktakeId),
                  message: `${overlap.partNo} at ${overlap.locationCode} is already being counted on stocktake ${overlap.stocktakeId}`,
                }),
              );
            }
          }
        }

        const lineIds = [
          ...new Set(places.flatMap((p) => ("_tag" in p ? [] : [lineAt.get(keyOf(p))!]))),
        ];
        const palletIds = [
          ...new Set(
            places.flatMap((p) => ("_tag" in p || p.palletId === null ? [] : [p.palletId])),
          ),
        ];
        if (lineIds.length > 0) {
          yield* sql`
            SELECT id FROM stocktake_lines WHERE id IN ${sql.in(lineIds)}
            ORDER BY id FOR NO KEY UPDATE
          `.pipe(Effect.orDie);
        }
        // A pallet moved to another location since it was counted has its count on another line.
        if (palletIds.length > 0) {
          yield* sql`
            SELECT id FROM pallets WHERE id IN ${sql.in(palletIds)} ORDER BY id FOR UPDATE
          `.pipe(Effect.orDie);
        }
        const before =
          lineIds.length === 0
            ? []
            : yield* sql`
                SELECT sc.id, sc.pallet_id AS "palletId", sc.quantity::float8 AS quantity,
                       said_by(u.name, sc.via_ai) AS "countedBy", sc.counted_at AS "countedAt",
                       sc.line_id AS "lineId", sc.scanned_code AS "scannedCode",
                       p.part_no AS "partNo", l.location_code AS "locationCode"
                FROM stocktake_counts sc
                JOIN stocktake_lines l ON l.id = sc.line_id
                JOIN parts p ON p.id = l.part_id
                LEFT JOIN auth_user u ON u.id = sc.counted_by
                WHERE l.stocktake_id = ${header.id}
                  AND (sc.line_id IN ${sql.in(lineIds)}
                       ${palletIds.length > 0 ? sql`OR sc.pallet_id IN ${sql.in(palletIds)}` : sql``})
                ORDER BY sc.id
              `.pipe(Effect.flatMap(decodeEarlierCounts), Effect.orDie);

        const linePart = new Map(
          lineIds.length === 0
            ? []
            : (yield* sql`
                SELECT l.id, p.kind, p.part_no AS "partNo"
                FROM stocktake_lines l JOIN parts p ON p.id = l.part_id
                WHERE l.id IN ${sql.in(lineIds)}
              `.pipe(Effect.flatMap(decodeLineParts), Effect.orDie)).map((p) => [p.id, p]),
        );

        const replaced = new Set<number>();
        const taken: Array<{
          line_id: number;
          pallet_id: number | null;
          quantity: number;
          scanned_code: string;
        }> = [];
        const entered = inputs.map((input, n): Entered => {
          const place = places[n]!;
          if ("_tag" in place) return { error: place, sameRow: false };
          const lineId = lineAt.get(keyOf(place))!;
          const overlap = overlaps.get(lineId);
          if (overlap) return { error: overlap, sameRow: false };
          const parted = partPieceText(linePart.get(lineId)!, input.quantity);
          if (parted !== null) {
            return { error: new ValidationFailed({ message: parted }), sameRow: false };
          }
          const { palletId } = place;
          const code = input.lineId === undefined ? (input.code?.trim() ?? "") : "";
          const samePallet =
            palletId === null ? undefined : taken.find((t) => t.pallet_id === palletId);
          if (samePallet) {
            return {
              error: new ValidationFailed({
                message: `Pallet P${palletId} is in the file more than once, first as ${samePallet.quantity}`,
              }),
              sameRow: false,
            };
          }
          const onPallet = before.filter((c) => palletId !== null && c.palletId === palletId);
          const earlier =
            onPallet.length > 0
              ? onPallet
              : before.filter(
                  (c) => c.lineId === lineId && (palletId === null || c.palletId === null),
                );
          if (input.wholeLine) {
            const total = before
              .filter((c) => c.lineId === lineId)
              .reduce<number | null>(
                (sum, c) => round2((sum ?? 0) + c.quantity),
                taken
                  .filter((t) => t.line_id === lineId)
                  .reduce<number | null>((sum, t) => round2((sum ?? 0) + t.quantity), null),
              );
            if (total !== null) {
              return {
                error: new ValidationFailed({
                  message: `${code} at ${place.locationCode} is already counted: ${total}`,
                }),
                sameRow: false,
              };
            }
          }
          if (earlier.length > 0) {
            const seen = input.countsSeen;
            const answered =
              input.ifCounted !== undefined &&
              (seen === undefined ||
                (seen.length === earlier.length && earlier.every((c) => seen.includes(c.id))));
            if (!answered) {
              const [first] = earlier;
              return {
                error: new AlreadyCounted({
                  palletId,
                  lineId,
                  partNo: first!.partNo,
                  locationCode: first!.locationCode,
                  earlier: earlier.map(({ id, palletId, quantity, countedBy, countedAt }) => ({
                    id,
                    palletId,
                    quantity,
                    countedBy,
                    countedAt,
                  })),
                }),
                sameRow: earlier.some(
                  (c) =>
                    c.quantity === input.quantity &&
                    c.scannedCode.toUpperCase() === code.toUpperCase(),
                ),
              };
            }
            if (input.ifCounted === "replace") for (const c of earlier) replaced.add(c.id);
          }
          taken.push({
            line_id: lineId,
            pallet_id: palletId,
            quantity: input.quantity,
            scanned_code: code,
          });
          return { lineId };
        });

        if (replaced.size > 0) {
          yield* sql`DELETE FROM stocktake_counts WHERE id IN ${sql.in([...replaced])}`.pipe(
            Effect.orDie,
          );
        }
        const saved =
          taken.length === 0
            ? []
            : yield* sql`
                INSERT INTO stocktake_counts (line_id, pallet_id, quantity, scanned_code, counted_by)
                SELECT line_id, pallet_id, quantity, scanned_code, ${me}
                FROM json_to_recordset(${JSON.stringify(taken)}::json)
                       AS i(line_id int, pallet_id int, quantity numeric, scanned_code text)
                RETURNING id
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        // A line added for a count that wasn't taken after all.
        if (added.length > 0) {
          yield* sql`
            DELETE FROM stocktake_lines l WHERE l.id IN ${sql.in(added)}
              AND NOT EXISTS (SELECT 1 FROM stocktake_counts WHERE line_id = l.id)
          `.pipe(Effect.orDie);
        }
        return { entered, countIds: saved.map((row) => row.id) };
      });

      /** Asks about a pallet the books have in another location, or moves it to this one. */
      const placePallet = Effect.fn("StocktakeRepo.placePallet")(function* (
        stocktakeId: number,
        code: string,
        { at, act }: NonNullable<RecordCountInput["elsewhere"]>,
      ) {
        const id = palletNumber(code);
        if (id === undefined || act === "leave") return;
        const header = yield* lockHeader(stocktakeId, "share");
        const [pallet] = yield* sql`
          SELECT pl.id, pl.location_code AS "locationCode", pl.quantity::float8 AS quantity,
                 p.part_no AS "partNo", p.kind, p.customer_code AS "customerCode"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          WHERE pl.id = ${id} AND p.kind <> 'board'
            AND NOT EXISTS (SELECT 1 FROM parts named WHERE upper(named.part_no) = ${code.toUpperCase()})
          FOR UPDATE OF pl
        `.pipe(Effect.flatMap(decodeFoundPallets), Effect.orDie);
        if (!pallet || pallet.locationCode === at) return;
        if (act === "ask") {
          return yield* new PalletElsewhere({
            palletId: pallet.id,
            partNo: pallet.partNo,
            locationCode: pallet.locationCode,
            quantity: pallet.quantity,
            at,
            canLeave: header.locationCode === null,
          });
        }
        yield* references.check("locationCode", "location", at);
        yield* holdsPart(sql, at, pallet);
        yield* ledger.relocate(pallet.id, at, {
          reference: `TO ${at}`,
          toReference: `FROM ${pallet.locationCode}`,
        });
      });

      const recordCount = Effect.fn("StocktakeRepo.recordCount")(
        function* ({ stocktakeId, elsewhere, ...input }: RecordCountInput) {
          if (elsewhere !== undefined && input.lineId === undefined) {
            yield* placePallet(stocktakeId, input.code?.trim() ?? "", elsewhere);
          }
          const { entered, countIds } = yield* enter(stocktakeId, [input]);
          const [result] = entered;
          if (result!.error) return yield* result!.error;
          const me = yield* actorId;
          const [saved] = yield* sql`${countSelect(me)} WHERE sc.id = ${countIds[0]!}`.pipe(
            Effect.flatMap(decodeCounts),
            Effect.orDie,
          );
          return new StocktakeCountResult({ line: yield* findLine(result!.lineId), count: saved! });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const importCounts = Effect.fn("StocktakeRepo.importCounts")(
        function* (
          stocktakeId: number,
          rows: ReadonlyArray<StocktakeImportRow>,
          ifCounted?: "replace" | "add",
        ) {
          const { entered, countIds } = yield* enter(
            stocktakeId,
            rows.map((row) => (ifCounted ? { ...row, ifCounted } : row)),
          );
          const rejected: Array<{ row: number; code: string; message: string }> = [];
          const counted: Array<CountedImportRow> = [];
          for (const [index, result] of entered.entries()) {
            const { error } = result;
            if (!error) continue;
            const { code, quantity } = rows[index]!;
            const row = index + 1;
            if (error._tag === "AlreadyCounted") {
              const { partNo, locationCode, earlier } = error;
              const { sameRow } = result;
              counted.push({ row, code, quantity, partNo, locationCode, earlier, sameRow });
              continue;
            }
            const message =
              error._tag === "NotFound"
                ? `No part or pallet ${error.key}`
                : error._tag === "UnknownReference"
                  ? `Unknown location ${error.value}`
                  : error.message;
            rejected.push({ row, code, message });
          }
          return new StocktakeImportResult({ recorded: countIds.length, rejected, counted });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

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

      /** Holds a count, and its stocktake as it is, while the count is changed or deleted. */
      const lockCount = Effect.fn("StocktakeRepo.lockCount")(function* (id: number) {
        const [count] = yield* sql`
          SELECT sc.id, s.status, p.kind, p.part_no AS "partNo" FROM stocktake_counts sc
          JOIN stocktake_lines l ON l.id = sc.line_id
          JOIN parts p ON p.id = l.part_id
          JOIN stocktakes s ON s.id = l.stocktake_id
          WHERE sc.id = ${id}
          FOR UPDATE OF sc FOR SHARE OF s
        `.pipe(Effect.flatMap(decodeCountState), Effect.orDie);
        if (!count) return yield* new NotFound({ entity: "StocktakeCount", key: String(id) });
        if (count.status !== "counting") {
          return yield* new InvalidState({
            entity: "StocktakeCount",
            key: String(id),
            message: `The stocktake is ${count.status}; its counts can no longer change`,
          });
        }
        return count;
      });

      const changeCount = Effect.fn("StocktakeRepo.changeCount")(
        function* (id: number, quantity: number) {
          yield* requireWhole(yield* lockCount(id), quantity);
          const me = yield* actorId;
          // Whoever corrects it answers for the figure. `counted_at` stays: the stock was counted
          // then, and what moved since still did.
          yield* sql`
            UPDATE stocktake_counts SET quantity = ${quantity}, counted_by = ${me},
                   via_ai = DEFAULT
            WHERE id = ${id}
          `.pipe(Effect.orDie);
          const [changed] = yield* sql`${countSelect(me)} WHERE sc.id = ${id}`.pipe(
            Effect.flatMap(decodeCounts),
            Effect.orDie,
          );
          return changed!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const deleteCount = Effect.fn("StocktakeRepo.deleteCount")(
        function* (id: number) {
          yield* lockCount(id);
          yield* sql`DELETE FROM stocktake_counts WHERE id = ${id}`.pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const post = Effect.fn("StocktakeRepo.post")(
        function* (id: number, { zeroUncounted = false, confirmMoved = [] }: PostStocktakeInput) {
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
                   ${stockNow}::float8 AS "currentQty", mv.moved,
                   (SELECT sum(quantity) FROM stocktake_counts WHERE line_id = l.id)::float8
                     AS counted,
                   -- The adjustment is dated the day the line was counted; a line not counted,
                   -- the last day of the count. Never a day in a closed accounting period, whose
                   -- stock value it would change: then the first open one.
                   greatest(coalesce(
                     (SELECT max(counted_at) FROM stocktake_counts WHERE line_id = l.id),
                     (SELECT max(sc.counted_at) FROM stocktake_counts sc
                      JOIN stocktake_lines sl ON sl.id = sc.line_id WHERE sl.stocktake_id = ${id}),
                     now())::date,
                     CASE WHEN open_period_start() IS NOT NULL
                          THEN least(open_period_start(), current_date) END)::text AS "countedOn"
            FROM stocktake_lines l
            JOIN stocktakes s ON s.id = l.stocktake_id
            JOIN parts p ON p.id = l.part_id
            ${movedJoin}
            WHERE l.stocktake_id = ${id}
            ORDER BY l.id
          `.pipe(Effect.flatMap(decodePostLines), Effect.orDie);
          if (!zeroUncounted && lines.every((line) => line.counted === null)) {
            return yield* new ValidationFailed({ message: "Nothing has been counted yet" });
          }
          // Counts post against stock as it is now. Where stock moved after a line was counted,
          // its count would undo the movement, so each such line waits for the supervisor to say
          // its count is right, of the stock they looked at.
          const toPost = lines.filter((line) => line.counted !== null || zeroUncounted);
          const looked = new Map(confirmMoved.map((line) => [line.lineId, line.currentQty]));
          const moved = toPost.filter(
            (line) =>
              line.moved && round2((looked.get(line.id) ?? Number.NaN) - line.currentQty) !== 0,
          );
          if (moved.length > 0) {
            const named = moved
              .slice(0, 5)
              .map((line) => `${line.partNo} at ${line.locationCode}`)
              .join(", ");
            return yield* new InvalidState({
              entity: "Stocktake",
              key: String(id),
              message:
                `Stock moved after the count on ${moved.length} ` +
                `${moved.length === 1 ? "line" : "lines"} (${named}${moved.length > 5 ? ", …" : ""}): ` +
                "count them again, or tick each one whose count is right",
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
        pallets,
        listForPart,
        create,
        recordCount,
        importCounts,
        listCounts,
        changeCount,
        deleteCount,
        post,
        cancel,
      });
    }),
  );
}
