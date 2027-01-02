import {
  type AiConversionInput,
  cleanCombination,
  defaultPalletPrice,
  ItemNo,
  type ItemOrdering,
  itemNumber,
  listChanges,
  type PageSpecsInput,
  SamplePackingSlip,
  SPEC_SIZE_TOLERANCE_16THS,
  SpecArchiveCandidate,
  SpecArchivePreview,
  SpecCharge,
  type SpecChargeInput,
  SpecDesignPatch,
  SpecDetail,
  SpecEvent,
  type SpecEventKind,
  SpecQtyBreak,
  type SpecQtyBreakInput,
  SpecRouteOp,
  type SpecRouteOpInput,
  type SpecRpcs,
  SpecSample,
  SpecSizeMatch,
  type SpecStatus,
  SpecSummary,
  SpecVersionSummary,
  specChanges,
  type specSorts,
  ToolLocation,
} from "@rl-one/domain";
import { withToolingUnpaid } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  containsPattern,
  containsSized,
  customerMatches,
  isSizeTyped,
  startsPattern,
} from "../customers/sqlHelpers.ts";
import { RouteOps } from "../estimating/RouteOps.ts";
import {
  columnsOf,
  insertRows,
  pageOf,
  round,
  selectList,
  toColumns,
} from "../estimating/sqlSupport.ts";
import { MADE_QTY, ROUTE_OUTSIDE_WORK } from "../production/rows.ts";
import { NEXT_PLACE } from "../production/stepSql.ts";
import { settingsFrom } from "../quoting/QuotingSetupRepo.ts";
import { lastOrderOf } from "../sales/lastOrder.ts";
import { OrderPricing } from "../sales/OrderPricing.ts";
import { requirePieceUnit } from "../sales/priceUnits.ts";
import { actorId } from "../shared/Actor.ts";
import {
  AI_COPY_COLUMNS,
  AiRowFields,
  aiConversionOf,
  aiInsertColumns,
  aiSelect,
  aiUnreviewedSql,
  withoutAiColumns,
} from "../shared/AiConversions.ts";
import { atOnce } from "../shared/atOnce.ts";
import { ItemNumbers, References, StockLedger } from "../shared/index.ts";
import { itemFlutes } from "../shared/itemFlutes.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { keysetPage, type SortKey, wordKeys } from "../shared/Paging.ts";
import { beforeIncreaseSql } from "../shared/PriceToCome.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { given, oneOr, requireRecord } from "../shared/sqlParts.ts";
import { followItemChange, IN_USE } from "./itemChanges.ts";
import { ITEM_GAPS } from "./itemGaps.ts";
import { settlePartition } from "./partitionSheets.ts";
import { priceHistoryOf } from "./priceHistory.ts";
import { SAMPLE_MAKING } from "./sampleSql.ts";
import { usdPricesOf } from "./usdPrices.ts";
import { moveVersionStock } from "./versionStock.ts";

type Sent = Payloads<typeof SpecRpcs>;
type SpecRef = Sent["getSpec"];
type VersionOf = { readonly specNo: string; readonly versionNo: number };
/** `seen` is the part's fingerprint on the screen a save was made from (`SpecDetail.revisions`). */
type Edited = SpecRef & { readonly seen?: string };

/** A quote's number, which the item made from it takes. */
interface QuotedItem {
  readonly itemNo: string;
  readonly versionNo: number;
  /** As shown (CPP1001.1). */
  readonly reference: string;
  /** In place of "Quote CPP1001.1". */
  readonly reason?: string;
}

/** How `pageSpecs` orders each sort; the item number makes every spec unique. */
const itemNoKey: SortKey<SpecSummary> = { sql: "s.item_no", type: "text", value: (r) => r.specNo };
const specSortKeys: Record<(typeof specSorts)[number], ReadonlyArray<SortKey<SpecSummary>>> = {
  specNo: [itemNoKey],
  customer: [...wordKeys<SpecSummary>("c.name", (r) => r.customerName), itemNoKey],
  description: [...wordKeys<SpecSummary>("v.description", (r) => r.description), itemNoKey],
  status: [{ sql: "v.status", type: "text", value: (r) => r.status }, itemNoKey],
  created: [
    {
      sql: "date_trunc('milliseconds', s.created_at)",
      type: "timestamptz",
      value: (r) => r.createdAt.toISOString(),
    },
    itemNoKey,
  ],
};

/** An item as `get` reads it, less its last order, its US$ prices and the prices it was quoted at. */
export type SpecWithoutHistory = Omit<
  typeof SpecDetail.Type,
  "lastOrder" | "priceHistory" | "lastPriced" | "usdPrices"
>;

const designColumns = columnsOf(SpecDesignPatch.fields);

/** Approval is the move to approved; a first order makes a spec live; a dead one can be revived. */
const transitions: Record<SpecStatus, ReadonlyArray<SpecStatus>> = {
  pending: ["unapproved", "approved", "dead"],
  unapproved: ["approved", "pending", "dead"],
  approved: ["unapproved", "live", "dead"],
  live: ["dead", "approved"],
  dead: ["pending"],
};

const VersionRef = Schema.Struct({
  specId: Schema.Int,
  specNo: ItemNo,
  customerCode: Schema.String,
  latestVersion: Schema.Int,
  archived: Schema.Boolean,
  versionId: Schema.Int,
  versionNo: Schema.Int,
  status: Schema.String,
  ordered: Schema.Boolean,
  /** Converted by AI and not checked yet. */
  aiUnreviewed: Schema.Boolean,
});

const VersionRow = Schema.Struct({
  ...Struct.omit(SpecDetail.fields, [
    "qtyBreaks",
    "route",
    "charges",
    "versions",
    "aiConversion",
    "lastOrder",
    "priceHistory",
    "lastPriced",
    "usdPrices",
  ]),
  ...AiRowFields,
});

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

const listing = (items: ReadonlyArray<string>) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

type SpecPart = keyof SpecDetail["revisions"];

/**
 * When a part's rows were written, not what they hold: a fingerprint of prices would let staff who
 * may not see them check a guess.
 */
const rowsWritten = (table: string) =>
  `md5(coalesce((SELECT string_agg(r.xmin::text, ',' ORDER BY r.xmin::text) FROM ${table} r
                 WHERE r.spec_version_id = v.id), ''))`;

const REVISION: Record<SpecPart, string> = {
  design: `md5(row(${Object.values(designColumns)
    .map((column) => `v.${column}`)
    .join(", ")})::text)`,
  breaks: rowsWritten("spec_qty_breaks"),
  route: rowsWritten("spec_route_ops"),
  charges: rowsWritten("spec_charges"),
};

const CHANGED: Record<SpecPart, string> = {
  design: "Someone changed the item's design",
  breaks: "Someone changed the price breaks",
  route: "Someone changed the route",
  charges: "Someone changed the charges",
};

const REVISIONS = `json_build_object(${Object.entries(REVISION)
  .map(([part, sql]) => `'${part}', ${sql}`)
  .join(", ")})`;

const DETAIL_LISTS = `
  ${jsonRows(
    `SELECT qb.seq, qb.quantity, qb.total_cost_per_1000::float8 AS "totalCostPer1000",
            qb.markup_pct::float8 AS "markupPct", qb.price_each::float8 AS "priceEach",
            ${beforeIncreaseSql("spec_break", "qb.spec_version_id", "qb.seq", "qb.price_each")}
              AS "beforeIncrease",
            qb.price_fixed AS "priceFixed", qb.min_order_value::float8 AS "minOrderValue"
     FROM spec_qty_breaks qb WHERE qb.spec_version_id = v.id`,
    "x.seq",
  )} AS "qtyBreaks",
  ${jsonRows(
    `SELECT ro.seq, ro.machine_code AS "machineCode", ro.operation_code AS "operationCode",
            ro.setup_minutes AS "setupMinutes", ro.run_speed::float8 AS "runSpeed",
            ro.operators, ro.outside_process_code AS "outsideProcessCode",
            ${ROUTE_OUTSIDE_WORK} AS "outsideProcess", ro.piece
     FROM spec_route_ops ro WHERE ro.spec_version_id = v.id`,
    "x.seq",
  )} AS route,
  ${jsonRows(
    `SELECT sc.id, sc.description, sc.unit_code AS "unitCode", sc.price::float8 AS price,
            sc.amounts
     FROM spec_charges sc WHERE sc.spec_version_id = v.id`,
    "x.id",
  )} AS charges,
  ${jsonRows(
    `SELECT sv.version_no AS "versionNo", sv.status, sv.version_reason AS "versionReason",
            sv.created_at AS "createdAt", fp.id AS "partId",
            coalesce(st.stock, 0)::float8 AS stock, coalesce(st.free, 0)::float8 AS "freeStock"
     FROM spec_versions sv
     LEFT JOIN parts fp ON fp.spec_version_id = sv.id
     LEFT JOIN LATERAL (
       SELECT sum(pl.quantity) AS stock,
              sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL) AS free
       FROM pallets pl WHERE pl.part_id = fp.id AND pl.quantity > 0
     ) st ON true
     WHERE sv.spec_id = s.id`,
    `x."versionNo"`,
  )} AS versions`;

const decodeJsonBreaks = decodeJsonRows(SpecQtyBreak);
const decodeJsonRoute = decodeJsonRows(SpecRouteOp);
const decodeJsonCharges = decodeJsonRows(SpecCharge);
const decodeJsonVersions = decodeJsonRows(SpecVersionSummary);

const COPIED_LISTS = [
  [
    "spec_qty_breaks",
    "seq, quantity, total_cost_per_1000, markup_pct, price_each, price_fixed, min_order_value",
  ],
  [
    "spec_route_ops",
    "seq, machine_code, operation_code, setup_minutes, run_speed, operators, outside_process_code, piece",
  ],
  ["spec_charges", "description, unit_code, price, amounts", "ORDER BY id"],
  [
    "spec_components",
    "seq, component_spec_id, component_part_id, supplier_code, unit_cost, qty_per_kit, notes, moq, overs_pct, setup_cost",
  ],
  ["spec_costings", "quote_type, inputs, costed_at, costed_by"],
] as const;

const readRefs = rowsAs(VersionRef);
const readVersions = rowsAs(VersionRow);
const readSummaries = rowsAs(SpecSummary);
const readSizeMatches = rowsOf({ ...SpecSummary.fields, difference16ths: Schema.Int });
const readSamples = rowsAs(SpecSample);
const readSampleQuotes = rowsOf({
  id: Schema.Int,
  familyId: Schema.Int,
  reference: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  status: Schema.String,
  specNo: Schema.NullOr(Schema.String),
});
const readSlipFacts = rowsOf({ customerName: Schema.String, description: Schema.String });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));
const readIds = rowsOf({ id: Schema.Int });
const readOwners = rowsOf({ customerCode: Schema.String });
const readArchiveRows = rowsOf({ ...SpecArchiveCandidate.fields, held: Schema.Boolean });
const readHolds = rowAs(
  Schema.Struct({
    openLines: Schema.Int,
    openJobs: Schema.Int,
    openPurchases: Schema.Int,
    stock: Schema.Number,
  }),
);
const readEvents = rowsAs(SpecEvent);
const readPlaces = rowsOf({
  id: Schema.Int,
  customerCode: Schema.String,
  latestVersion: Schema.Int,
  archived: Schema.Boolean,
});
const readSpecNos = rowsOf({ id: Schema.Int, specNo: ItemNo });

/**
 * When a route may change beyond the latest version nobody has approved or ordered: `inPlace` while
 * it is out of date with the design or has no steps, `anyTime` at any status (a job already raised
 * keeps its own steps).
 */
export interface RouteAccess {
  readonly inPlace?: boolean;
  readonly anyTime?: boolean;
}

/** Specs, their versions, prices, routes, charges, status and samples. */
export class SpecRepo extends Context.Service<SpecRepo>()("rl-one/specs/SpecRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;
    const itemNumbers = yield* ItemNumbers;
    const routeOps = yield* RouteOps;
    const prices = yield* OrderPricing;
    const ledger = yield* StockLedger;

    const designSelect = sql.literal(selectList("v", designColumns));
    // What a new version or a copy takes from the one before.
    const designColumnList = sql.literal(
      [
        ...Object.values(designColumns),
        "pallet_price",
        "outside_work",
        "costing_outdated",
        "route_outdated",
      ].join(", "),
    );

    /** The item that had `specNo` before it was renumbered. */
    const formerSpec = (specNo: string) =>
      sql`SELECT spec_id FROM spec_former_item_nos WHERE former_item_no = ${specNo}`;

    /**
     * `lock` holds the spec and version rows, the two entering an order locks
     * (SalesOrderRepo.placeLine).
     */
    const findVersion = Effect.fn("SpecRepo.findVersion")(function* (ref: SpecRef, lock = false) {
      const named = sql`
          FROM specs s
          JOIN spec_versions v
            ON v.spec_id = s.id AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)
          WHERE s.item_no = ${ref.specNo} OR s.id = (${formerSpec(ref.specNo)})
          ORDER BY s.item_no = ${ref.specNo} DESC
          LIMIT 1`;
      const found = sql`
          SELECT s.id AS "specId", s.item_no AS "specNo", s.customer_code AS "customerCode",
                 s.latest_version AS "latestVersion", s.archived, v.id AS "versionId",
                 v.version_no AS "versionNo", v.status,
                 ${sql.literal(VERSION_ORDERED("v"))} AS ordered,
                 ${sql.literal(aiUnreviewedSql("s"))} AS "aiUnreviewed"
          ${named}
          ${lock ? sql`FOR UPDATE OF s, v` : sql``}
        `.pipe(readRefs);
      // Read again after the lock: the statement that waited for it still sees the parts as they
      // were before an order committed meanwhile. The two can share a trip (`fewerTrips`), as each
      // statement sees what was committed when it starts.
      const orderedNow = (of: Statement.Fragment) =>
        sql<{ id: number; ordered: boolean }>`
            SELECT v.id, ${sql.literal(VERSION_ORDERED("v"))} AS ordered ${of}
          `.pipe(Effect.orDie);
      const [[row], [again]] = lock
        ? yield* atOnce([found, orderedNow(named)])
        : [yield* found, []];
      if (!row) return yield* notFound("Spec", itemNumber(ref.specNo, ref.versionNo));
      if (!lock) return row;
      // The name can come to mean another version while the lock is waited for.
      const [ordered] =
        again?.id === row.versionId
          ? [again]
          : yield* orderedNow(sql`FROM spec_versions v WHERE v.id = ${row.versionId}`);
      return { ...row, ordered: ordered?.ordered ?? row.ordered };
    });

    const specState = (version: VersionOf, message: string) =>
      invalidState("Spec", itemNumber(version.specNo, version.versionNo), message);
    const itemState = (specNo: string, message: string) => invalidState("Spec", specNo, message);
    const requireCurrent = (found: VersionOf & { readonly archived: boolean }) =>
      found.archived ? specState(found, "The item is archived") : Effect.void;

    /** Locks a version for a change in place, at any status, of an item not archived. */
    const findUnarchived = Effect.fn("SpecRepo.findUnarchived")(function* (ref: SpecRef) {
      const found = yield* findVersion(ref, true);
      yield* requireCurrent(found);
      return found;
    });

    /**
     * Locks a version for a design change by staff who may not change one in place: the latest, not
     * yet approved and never ordered.
     */
    const findEditable = Effect.fn("SpecRepo.findEditable")(function* (ref: SpecRef) {
      const found = yield* findUnarchived(ref);
      const key = itemNumber(found.specNo, found.versionNo);
      if (found.versionNo !== found.latestVersion) {
        return yield* specState(
          found,
          `Item ${key} is not the latest version (${itemNumber(found.specNo, found.latestVersion)} is); raise a new version to change it`,
        );
      }
      if (found.ordered) {
        return yield* specState(
          found,
          `Item ${key} has been ordered; raise a new version to change it`,
        );
      }
      if (found.status === "approved" || found.status === "live") {
        return yield* specState(
          found,
          `Item ${key} is ${found.status}; make it unapproved or raise a new version to change it`,
        );
      }
      return found;
    });

    /** Refuses a save made from a screen older than someone else's change to the part (`seen`). */
    const checkSeen = Effect.fn("SpecRepo.checkSeen")(function* (
      found: VersionOf & { readonly versionId: number },
      part: SpecPart,
      seen: string | undefined,
    ) {
      if (seen === undefined) return;
      const [now] = yield* sql<{ revision: string }>`
          SELECT ${sql.literal(REVISION[part])} AS revision
          FROM spec_versions v WHERE v.id = ${found.versionId}
        `;
      if (now?.revision === seen) return;
      return yield* specState(
        found,
        `${CHANGED[part]} after you opened this, so yours was not saved; ${
          part === "route"
            ? "note what you changed, close this and make your change again"
            : "what you typed is still here: check it against theirs, then save again"
        }`,
      );
    });

    const readVersion = (where: Statement.Fragment) =>
      Effect.gen(function* () {
        const [row] = yield* sql`
            SELECT s.item_no AS "specNo", v.version_no AS "versionNo",
                   s.latest_version AS "latestVersion", s.customer_code AS "customerCode",
                   c.name AS "customerName", c.currency_code AS "currencyCode",
                   s.archived, v.status,
                   v.lost_reason_code AS "lostReasonCode",
                   s.potential_value::float8 AS "potentialValue",
                   s.hs_code AS "hsCode", s.origin_country AS "originCountry",
                   json_build_object('minQty', s.min_order_qty, 'reorderFrequency', s.reorder_frequency,
                                     'leadTimeDays', s.lead_time_days) AS ordering,
                   s.spec_no AS "legacySpecNo", ${sql.literal(aiSelect("s"))},
                   ARRAY(SELECT f.former_item_no FROM spec_former_item_nos f
                         WHERE f.spec_id = s.id
                         ORDER BY f.changed_at DESC, f.former_item_no) AS "formerItemNos",
                   ${designSelect}, v.pallet_price::float8 AS "palletPrice",
                   v.version_reason AS "versionReason", v.created_at AS "createdAt",
                   v.updated_at AS "updatedAt",
                   da.number AS "deliveryAddressNumber", da.name AS "deliveryAddressName",
                   CASE WHEN ct.id IS NULL THEN NULL
                        ELSE btrim(ct.forename || ' ' || ct.surname) END AS "contactName",
                   (SELECT nullif(t.location, '') FROM tooling t
                    WHERE t.kind = 'die' AND t.condition <> 'retired'
                      AND upper(t.number) = upper(btrim(v.die_ref))) AS "dieLocation",
                   (SELECT nullif(t.location, '') FROM tooling t
                    WHERE t.kind = 'plate' AND t.condition <> 'retired'
                      AND upper(t.number) = upper(btrim(v.print_ref))) AS "plateLocation",
                   (SELECT m.board_combination FROM materials m
                    WHERE m.id = coalesce(
                      (SELECT sm.material_id FROM supplier_materials sm
                       WHERE sm.id = v.supplier_material_id),
                      (SELECT bp.material_id FROM parts bp WHERE bp.id = v.stock_board_part_id)))
                     AS "gradeBoardCombination",
                   ${sql.literal(itemFlutes("v"))} AS flutes,
                   ${sql.literal(REVISIONS)} AS revisions,
                   ${sql.literal(IN_USE(VERSION_ORDERED("v")))} AS "inUse",
                   json_build_object('costing', v.costing_outdated, 'route', v.route_outdated)
                     AS outdated,
                   ${sql.literal(ITEM_GAPS)} AS gaps,
                   ${sql.literal(DETAIL_LISTS)}
            FROM spec_versions v
            JOIN specs s ON s.id = v.spec_id
            JOIN customers c ON c.code = s.customer_code
            LEFT JOIN delivery_addresses da ON da.id = v.delivery_address_id
            LEFT JOIN contacts ct ON ct.id = v.contact_id
            WHERE ${where}
          `.pipe(Effect.orDie);
        if (!row) return undefined;
        const [version] = yield* readVersions(Effect.succeed([row]));
        return {
          ...withoutAiColumns(version!),
          aiConversion: aiConversionOf(version!),
          qtyBreaks: yield* decodeJsonBreaks(row.qtyBreaks),
          route: yield* decodeJsonRoute(row.route),
          charges: yield* decodeJsonCharges(row.charges),
          versions: yield* decodeJsonVersions(row.versions),
        } satisfies SpecWithoutHistory;
      });

    const withHistory = (version: SpecWithoutHistory) =>
      atOnce({
        usdPrices: usdPricesOf(sql, prices, version),
        lastOrder: lastOrderOf(sql, version.specNo),
        history: priceHistoryOf(sql, version.specNo, version.customerCode),
      }).pipe(
        Effect.map(({ history, ...also }) => new SpecDetail({ ...version, ...also, ...history })),
      );

    const detail = Effect.fn("SpecRepo.detail")(function* (versionId: number) {
      const found = yield* readVersion(sql`v.id = ${versionId}`);
      return found
        ? yield* withHistory(found)
        : yield* Effect.die(new Error(`item version ${versionId} is missing`));
    });

    const saved = <E, R>(save: Effect.Effect<number, E, R>) =>
      save.pipe(atomic(sql), Effect.flatMap(detail));

    /** `get` without the last order and price history, each of which is another trip. */
    const getWithoutHistory = Effect.fn("SpecRepo.getWithoutHistory")(function* (ref: SpecRef) {
      // A version asked for by its whole number (CPP1001.1), as it is typed or read out.
      const whole = ref.versionNo === undefined ? /^(.+)\.([1-9]\d{0,3})$/.exec(ref.specNo) : null;
      const found =
        (yield* readVersion(
          sql`s.item_no = ${ref.specNo}
                AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)`,
        )) ??
        (whole
          ? yield* readVersion(
              sql`s.item_no = ${whole[1]!} AND v.version_no = ${Number(whole[2]) + 1}`,
            )
          : undefined) ??
        // A number it had before it was renumbered: an old link or old paperwork.
        (yield* readVersion(
          sql`s.id = (${formerSpec(ref.specNo)})
                AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)`,
        ));
      if (!found) return yield* notFound("Spec", itemNumber(ref.specNo, ref.versionNo));
      return found;
    });

    const get = Effect.fn("SpecRepo.get")(function* (ref: SpecRef) {
      return yield* withHistory(yield* getWithoutHistory(ref));
    });

    const specStock = sql`(
        SELECT coalesce(sum(pa.quantity), 0)::float8
        FROM parts sp JOIN spec_versions sv ON sv.id = sp.spec_version_id
        JOIN pallets pa ON pa.part_id = sp.id AND pa.quantity > 0
        WHERE sv.spec_id = s.id AND sp.kind = 'finished'
      )`;

    const summaryFrom = sql`
        SELECT s.item_no AS "specNo", v.version_no AS "versionNo",
               s.customer_code AS "customerCode", c.name AS "customerName",
               v.customer_ref AS "customerRef", v.alt_ref AS "altRef", v.description, v.status,
               st.style_no AS "styleNo",
               -- The board's flute: a style's names a group ("D" is any double wall).
               coalesce(m.flute_code, bm.flute_code, st.flute_code) AS "fluteCode",
               v.length_16ths AS "length16ths", v.width_16ths AS "width16ths",
               v.depth_16ths AS "depth16ths", coalesce(m.grade, bm.grade) AS grade,
               v.blank_width_16ths AS "blankWidth16ths",
               v.blank_length_16ths AS "blankLength16ths", ${specStock} AS stock,
               s.archived, s.potential_value::float8 AS "potentialValue",
               ${sql.literal(aiUnreviewedSql("s"))} AS "aiUnreviewed",
               s.created_at AS "createdAt", item_flag_ids(s.id) AS "flagIds"
      `;
    const styleAndBoard = sql`
        LEFT JOIN styles st ON st.id = v.style_id
        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
        LEFT JOIN materials m ON m.id = sm.material_id
        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
        LEFT JOIN materials bm ON bm.id = bp.material_id`;
    const summaryJoins = sql`
        FROM specs s
        JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
        JOIN customers c ON c.code = s.customer_code
        ${styleAndBoard}
      `;

    /** The filters `list` and `page` share; `also` is more that a search may match. */
    const specsLike = (
      query: Pick<
        PageSpecsInput,
        "archived" | "customerCode" | "stockedOnly" | "createdBy" | "search"
      >,
      also: (pattern: string) => ReadonlyArray<Statement.Fragment> = () => [],
    ) => {
      const search = query.search?.trim();
      const pattern = containsPattern(search ?? "");
      return given(
        sql`s.archived = ${query.archived ?? false}`,
        query.customerCode && sql`s.customer_code = ${query.customerCode}`,
        query.stockedOnly && sql`${specStock} > 0`,
        query.createdBy &&
          sql`s.created_by IN (SELECT u.id FROM auth_user u
                               WHERE lower(u.email) = ${query.createdBy.toLowerCase()})`,
        search &&
          sql.or([
            sql`item_number(s.item_no, v.version_no) ILIKE ${pattern}`,
            sql`s.spec_no::text LIKE ${startsPattern(search)}`,
            sql`v.customer_ref ILIKE ${pattern}`,
            sql`v.alt_ref ILIKE ${pattern}`,
            sql`v.die_ref ILIKE ${pattern}`,
            sql`${containsSized(sql, "v.description", search)}`,
            sql`${isSizeTyped(sql, "v", search)}`,
            ...also(pattern),
          ]),
      );
    };

    const list = Effect.fn("SpecRepo.list")(function* (query: Sent["listSpecs"]) {
      const page = pageOf(query);
      return yield* sql`
          ${summaryFrom} ${summaryJoins}
          WHERE ${sql.and([...specsLike(query), ...given(query.status && sql`v.status = ${query.status}`)])}
          ORDER BY s.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `.pipe(readSummaries);
    });

    const page = Effect.fn("SpecRepo.page")(function* (query: PageSpecsInput) {
      const sort = query.sort ?? { by: "created", desc: true };
      const paging = keysetPage(sql, specSortKeys[sort.by], {
        after: query.after,
        limit: query.limit,
        flip: sort.desc,
      });
      const where = sql.and([
        ...specsLike(query, (pattern) => [
          sql`${customerMatches(sql, "s.customer_code", pattern)}`,
        ]),
        ...given(
          query.statuses?.length && sql`v.status IN ${sql.in(query.statuses)}`,
          query.aiUnreviewed && sql`${sql.literal(aiUnreviewedSql("s"))}`,
          query.noOriginalQuote &&
            sql`(s.ai_source_file IS NOT NULL AND NOT EXISTS (
                   SELECT 1 FROM attachments a WHERE a.spec_id = s.id AND a.original_quote))`,
          paging.where,
        ),
      ]);
      const rows = yield* sql`
          ${summaryFrom} ${summaryJoins}
          WHERE ${where}
          ORDER BY ${paging.orderBy}
          LIMIT ${paging.limit}
        `.pipe(readSummaries);
      return paging.page(rows);
    });

    const searchBySize = Effect.fn("SpecRepo.searchBySize")(function* (
      query: Sent["searchSpecsBySize"],
    ) {
      const page = pageOf(query);
      const tolerance = query.tolerance16ths ?? SPEC_SIZE_TOLERANCE_16THS;
      const dl = sql`abs(v.length_16ths - ${query.length16ths}::int)`;
      const dw = sql`abs(v.width_16ths - ${query.width16ths}::int)`;
      const dd = sql`abs(v.depth_16ths - ${query.depth16ths}::int)`;
      // Each size within the tolerance, as a range on the column so an index can serve it.
      const near = (column: string, size: number) =>
        sql`${sql.literal(column)} BETWEEN ${size}::int - ${tolerance}::int
                                       AND ${size}::int + ${tolerance}::int`;
      const where = given(
        near("v.length_16ths", query.length16ths),
        near("v.width_16ths", query.width16ths),
        near("v.depth_16ths", query.depth16ths),
        !query.includeArchived && sql`NOT s.archived`,
        query.customerCode && sql`s.customer_code = ${query.customerCode}`,
        query.styleNo !== undefined && sql`st.style_no = ${query.styleNo}`,
      );
      const rows = yield* sql`
          ${summaryFrom}, (${dl} + ${dw} + ${dd}) AS "difference16ths"
          ${summaryJoins}
          WHERE ${sql.and(where)}
          ORDER BY "difference16ths", s.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `.pipe(readSizeMatches);
      return rows.map(
        ({ difference16ths, ...spec }) =>
          new SpecSizeMatch({ spec: new SpecSummary(spec), difference16ths }),
      );
    });

    const requireCustomer = (code: string) =>
      requireRecord(sql, "Customer", ["customers", "code"], code);

    const requireOwn = Effect.fn("SpecRepo.requireOwn")(function* (
      customerCode: string,
      [entity, table, words]: readonly [entity: string, table: string, words: string],
      id: number | null | undefined,
    ) {
      if (id == null) return;
      const [row] = yield* sql`
          SELECT customer_code AS "customerCode" FROM ${sql(table)} WHERE id = ${id}
        `.pipe(readOwners);
      if (!row) return yield* notFound(entity, id);
      if (row.customerCode !== customerCode) {
        return yield* invalid(`${words} ${id} is not one of ${customerCode}'s`);
      }
    });

    const checkSupplierMaterial = (id: number | null | undefined) =>
      requireRecord(sql, "SupplierMaterial", ["supplier_materials", "id"], id);

    const checkBoardPart = Effect.fn("SpecRepo.checkBoardPart")(function* (
      id: number | null | undefined,
    ) {
      if (id == null) return;
      const rows = yield* sql<{ kind: string }>`SELECT kind FROM parts WHERE id = ${id}`;
      if (rows.length === 0) return yield* notFound("Part", id);
      if (rows[0]!.kind !== "board") return yield* invalid(`Part ${id} is not a board part`);
    });

    const checkDesign = Effect.fn("SpecRepo.checkDesign")(function* (
      customerCode: string,
      input: SpecDesignPatch,
    ) {
      yield* references.checkAll([
        ["classificationCode", "classification", input.classificationCode],
        ["palletTypeCode", "pallet_type", input.palletTypeCode],
        ["priceUnitCode", "unit", input.priceUnitCode],
      ]);
      if (input.priceUnitCode !== undefined) yield* requirePieceUnit(sql, input.priceUnitCode);
      yield* atOnce([
        requireRecord(sql, "Style", ["styles", "id"], input.styleId),
        checkSupplierMaterial(input.supplierMaterialId),
        checkBoardPart(input.stockBoardPartId),
        checkSupplierMaterial(input.innerSupplierMaterialId),
        checkBoardPart(input.innerStockBoardPartId),
      ]);
      yield* requireOwn(
        customerCode,
        ["DeliveryAddress", "delivery_addresses", "Delivery address"],
        input.deliveryAddressId,
      );
      yield* requireOwn(customerCode, ["Contact", "contacts", "Contact"], input.contactId);
    });

    /** Rules over the whole stored version, checked after a write (which then rolls back). */
    const checkStoredDesign = Effect.fn("SpecRepo.checkStoredDesign")(function* (
      versionId: number,
      input: SpecDesignPatch,
    ) {
      // Reverse scores are cross score lines. A write that names them must name lines the
      // cross scores have; one that changes only the scores drops the lines no longer there.
      if (input.crossReverseScores === undefined) {
        yield* sql`
            UPDATE spec_versions
            SET cross_reverse_scores = ARRAY(
              SELECT r FROM unnest(cross_reverse_scores) r
              WHERE r < cardinality(cross_scores_16ths) ORDER BY r)
            WHERE id = ${versionId}
              AND EXISTS (SELECT 1 FROM unnest(cross_reverse_scores) r
                          WHERE r >= cardinality(cross_scores_16ths))
          `;
      } else {
        const [past] = yield* sql<{ line: number; lines: number }>`
            SELECT r AS line, greatest(cardinality(cross_scores_16ths) - 1, 0) AS lines
            FROM spec_versions, unnest(cross_reverse_scores) r
            WHERE id = ${versionId} AND r >= cardinality(cross_scores_16ths)
            ORDER BY r LIMIT 1
          `;
        if (past) {
          return yield* invalid(
            past.lines === 0
              ? "Reverse scores are cross score lines, and the item has no cross score lines"
              : `Reverse score line ${past.line} is past the item's ${past.lines} cross score lines`,
          );
        }
      }
      const rules = [
        [
          sql`v.supplier_material_id IS NOT NULL AND v.stock_board_part_id IS NOT NULL`,
          "Board is either a supplier material or a stock board, not both",
        ],
        [
          sql`(v.inner_blank_width_16ths > 0) <> (v.inner_blank_length_16ths > 0)`,
          "The inner sleeve's own size needs both its height and its length, or neither to make it the outer's size",
        ],
        [
          sql`v.inner_supplier_material_id IS NOT NULL AND v.inner_stock_board_part_id IS NOT NULL`,
          "The inner sleeve's board is either a supplier material or a stock board, not both",
        ],
        [
          sql`NOT v.inner_sleeve AND (v.inner_supplier_material_id IS NOT NULL
                                      OR v.inner_stock_board_part_id IS NOT NULL)`,
          "Only a laminated item with an inner sleeve has an inner board",
        ],
        [
          sql`(v.sheet_deckle_16ths = 0) <> (v.sheet_chop_16ths = 0)`,
          "An ordered sheet has both a width and a length, or neither",
        ],
        [
          sql`(v.die_width_16ths = 0) <> (v.die_length_16ths = 0)`,
          "A die size has both a width and a length, or neither",
        ],
        [
          sql`style.components < 3 AND (cardinality(v.component3_mill_scores_16ths) > 0
                                        OR cardinality(v.component3_cross_scores_16ths) > 0)`,
          "Only an item whose style has three components has component 3 scores",
        ],
        // A partition carries its short pieces as component 2 whatever its style (card 121).
        [
          sql`style.components < 2 AND v.partition_pieces IS NULL
              AND (v.blank2_width_16ths > 0 OR v.blank2_length_16ths > 0
                   OR v.number_out_deckle2 > 1 OR v.number_out_chop2 > 1
                   OR cardinality(v.component2_mill_scores_16ths) > 0
                   OR cardinality(v.component2_cross_scores_16ths) > 0)`,
          "Only an item whose style has two or more components has a second component's blank, number out or scores",
        ],
      ] as const;
      const [[stored]] = yield* atOnce([
        sql<{ broken: string | null }>`
          SELECT CASE ${sql.join(" ", false)(rules.map(([is, why]) => sql`WHEN ${is} THEN ${why}::text`))}
                 END AS broken
          FROM spec_versions v
          CROSS JOIN LATERAL (SELECT count(*) AS components FROM style_components sc
                              WHERE sc.style_id = v.style_id) style
          WHERE v.id = ${versionId}
        `,
        sql`
          UPDATE spec_versions SET die_cut_type = NULL
          WHERE id = ${versionId} AND NOT die_cut AND die_cut_type IS NOT NULL
        `,
      ]);
      if (stored?.broken) return yield* invalid(stored.broken);
      yield* settlePartition(sql, versionId, input);
    });

    const designRow = (input: SpecDesignPatch) => {
      const row = toColumns(input, designColumns);
      if (input.boardCombination !== undefined) {
        const combination = cleanCombination(input.boardCombination);
        row.board_combination = combination === null ? null : JSON.stringify(combination);
      }
      if (input.partitionPieces !== undefined) {
        row.partition_pieces =
          input.partitionPieces === null ? null : JSON.stringify(input.partitionPieces);
      }
      if (input.crossReverseScores !== undefined) {
        row.cross_reverse_scores = [...new Set(input.crossReverseScores)].sort((a, b) => a - b);
      }
      return row;
    };

    const touch = (versionId: number) =>
      sql`UPDATE spec_versions SET updated_at = now() WHERE id = ${versionId}`.pipe(
        Effect.as(versionId),
      );

    const writeRoute = Effect.fn("SpecRepo.writeRoute")(function* (
      versionId: number,
      route: ReadonlyArray<SpecRouteOpInput>,
    ) {
      const ops = yield* routeOps.resolve(route);
      yield* sql`DELETE FROM spec_route_ops WHERE spec_version_id = ${versionId}`;
      const pieces = new Map(route.map((op) => [op.seq, op.piece ?? "outer"]));
      const rows = ops.map((op) => ({
        spec_version_id: versionId,
        ...op,
        piece: pieces.get(op.seq) ?? "outer",
      }));
      yield* insertRows(sql, "spec_route_ops", rows);
    });

    const copyChildren = (fromVersionId: number, toVersionId: number) =>
      Effect.forEach(
        COPIED_LISTS,
        ([table, columns, order = ""]) => sql`
          INSERT INTO ${sql.literal(table)} (spec_version_id, ${sql.literal(columns)})
          SELECT ${toVersionId}, ${sql.literal(columns)} FROM ${sql.literal(table)}
          WHERE spec_version_id = ${fromVersionId} ${sql.literal(order)}
        `,
        { discard: true },
      );

    /**
     * Gives copied breaks the approved price increases of the ones they came from: only these rows
     * say what a break is before the increase's date (`price_on`), or let undo put it back.
     */
    const copyIncreases = (fromVersionId: number, toVersionId: number, pendingOnly: boolean) =>
      sql`
          INSERT INTO price_increase_changes (increase_id, target, customer_code, spec_version_id,
                                              seq, old_price, new_price, old_markup_pct,
                                              new_markup_pct)
          SELECT ch.increase_id, ch.target, ch.customer_code, ${toVersionId}::int, ch.seq,
                 ch.old_price, ch.new_price, ch.old_markup_pct, ch.new_markup_pct
          FROM price_increase_changes ch JOIN price_increases pi ON pi.id = ch.increase_id
          WHERE ch.target = 'spec_break' AND ch.spec_version_id = ${fromVersionId}
            AND pi.status = 'applied'
            AND ${pendingOnly ? sql`pi.effective_date > current_date` : sql`true`}
          ORDER BY ch.id
        `;

    /**
     * An item takes its quote's number; a requote won on an item already made is its next version,
     * so it stays current. With no quote number, or one that now names another customer's item, it
     * takes the customer's next number.
     */
    const placeItem = Effect.fn("SpecRepo.placeItem")(function* (
      customerCode: string,
      quoted: QuotedItem | undefined,
    ) {
      const [existing] =
        quoted === undefined
          ? []
          : yield* sql`
                SELECT id, customer_code AS "customerCode", latest_version AS "latestVersion",
                       archived
                FROM specs WHERE item_no = ${quoted.itemNo} FOR UPDATE
              `.pipe(readPlaces);
      if (quoted !== undefined && existing?.customerCode === customerCode) {
        // A version raised since the quote was numbered: the won design is the newer one.
        const versionNo =
          quoted.versionNo > existing.latestVersion
            ? quoted.versionNo
            : yield* itemNumbers.nextVersion(quoted.itemNo);
        yield* sql`
            UPDATE specs SET latest_version = ${versionNo}, archived = false
            WHERE id = ${existing.id}
          `;
        if (existing.archived) {
          yield* recordEvent(existing.id, "restored", { note: `Quote ${quoted.reference} won` });
        }
        return { specId: existing.id, itemNo: quoted.itemNo, versionNo, isNew: false };
      }
      const own = quoted !== undefined && existing === undefined;
      const itemNo = own ? quoted.itemNo : yield* itemNumbers.next(customerCode);
      const versionNo = own ? quoted.versionNo : 1;
      const spec = yield* sql`
          INSERT INTO specs (item_no, customer_code, latest_version, created_by)
          VALUES (${itemNo}, ${customerCode}, ${versionNo}, ${yield* actorId})
          RETURNING id
        `.pipe(readId);
      return { specId: spec.id, itemNo, versionNo, isNew: true };
    });

    const writeNew = Effect.fn("SpecRepo.create")(function* (
      input: SpecDesignPatch & {
        readonly customerCode: string;
        readonly route?: ReadonlyArray<SpecRouteOpInput>;
        readonly quoted?: QuotedItem;
        readonly aiConversion?: AiConversionInput;
        readonly palletPrice?: number | null;
      },
    ) {
      yield* atOnce([requireCustomer(input.customerCode), checkDesign(input.customerCode, input)]);
      const createdBy = yield* actorId;
      const { specId, itemNo, versionNo, isNew } = yield* placeItem(
        input.customerCode,
        input.quoted,
      );
      if (input.aiConversion !== undefined) {
        yield* sql`
                UPDATE specs SET ${sql.update(aiInsertColumns(input.aiConversion))}
                WHERE id = ${specId}
              `;
      }
      // A requote that says nothing about pallets leaves the item's price as it is.
      const [before] = isNew
        ? []
        : yield* sql<{ price: number | null }>`
                  SELECT pallet_price::float8 AS price FROM spec_versions
                  WHERE spec_id = ${specId} ORDER BY version_no DESC LIMIT 1
                `;
      const { id: versionId } = yield* sql`
              INSERT INTO spec_versions ${sql.insert({
                spec_id: specId,
                version_no: versionNo,
                status: "pending",
                version_reason:
                  input.quoted && versionNo > 1
                    ? (input.quoted.reason ?? `Quote ${input.quoted.reference}`)
                    : "",
                created_by: createdBy,
                pallet_price: input.palletPrice ?? before?.price ?? null,
                ...designRow(input),
              })}
              RETURNING id
            `.pipe(readId);
      yield* checkStoredDesign(versionId, input);
      if (input.route !== undefined) {
        yield* writeRoute(versionId, input.route);
      } else if (input.styleId != null) {
        yield* sql`
                INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, operation_code,
                                            setup_minutes, run_speed, operators,
                                            outside_process_code)
                SELECT ${versionId}, seq, machine_code, operation_code, setup_minutes, run_speed,
                       operators, outside_process_code
                FROM style_route_ops WHERE style_id = ${input.styleId}
              `;
      }
      return { specId, versionId, specNo: ItemNo.make(itemNo), versionNo };
    }, atomic(sql));
    const create = flow(
      writeNew,
      Effect.flatMap(({ versionId }) => detail(versionId)),
    );

    /** A sample's job is made to the design as it stands. */
    const requireNoSampleBeingMade = Effect.fn("SpecRepo.requireNoSampleBeingMade")(function* (
      found: VersionOf & { readonly versionId: number },
    ) {
      const [job] = yield* sql<{ woNo: number }>`
          SELECT w.wo_no AS "woNo" FROM works_orders w JOIN parts p ON p.id = w.part_id
          WHERE p.spec_version_id = ${found.versionId} AND w.spec_sample_id IS NOT NULL
            AND w.status IN ('open', 'in_progress')
          ORDER BY w.wo_no LIMIT 1
        `;
      if (job) {
        return yield* specState(
          found,
          `Item ${itemNumber(found.specNo, found.versionNo)} is being made as a sample on job ${job.woNo}; finish or cancel that job to change it`,
        );
      }
    });

    const designOf = (versionId: number) =>
      sql<{ design: SpecDesignPatch; row: string }>`
          SELECT row_to_json(d) AS design, to_jsonb(sv)::text AS row
          FROM spec_versions sv CROSS JOIN LATERAL (SELECT ${designSelect} FROM spec_versions v
                                                    WHERE v.id = sv.id) d
          WHERE sv.id = ${versionId}
        `.pipe(Effect.map((rows) => rows[0]!));

    /** Writes a design onto a locked version, and answers what that changed. */
    const writeDesign = Effect.fn("SpecRepo.writeDesign")(function* (
      found: { readonly versionId: number; readonly customerCode: string },
      input: SpecDesignPatch,
    ) {
      yield* checkDesign(found.customerCode, input);
      const before = yield* designOf(found.versionId);
      if (input.description?.trim() === "" && before.design.description !== "") {
        return yield* invalid("Describe the product");
      }
      const patch = designRow(input);
      if (Object.keys(patch).length > 0) {
        yield* sql`
            UPDATE spec_versions SET ${sql.update(patch)} WHERE id = ${found.versionId}
          `;
        yield* sql`
            UPDATE parts p SET description = v.description FROM spec_versions v
            WHERE v.id = ${found.versionId} AND p.spec_version_id = v.id
              AND p.description <> v.description
          `;
      }
      yield* touch(found.versionId);
      yield* checkStoredDesign(found.versionId, input);
      const after = yield* designOf(found.versionId);
      const changes = specChanges(before.design, after.design);
      if (changes.costing.length + changes.route.length > 0) {
        const added = (labels: ReadonlyArray<string>, column: string) => sql`
            ${sql.literal(column)} || ARRAY(
              SELECT l FROM unnest(${[...labels]}::text[]) WITH ORDINALITY AS n(l, i)
              WHERE l <> ALL (${sql.literal(column)}) ORDER BY i)`;
        yield* sql`
            UPDATE spec_versions v
            SET costing_outdated = CASE
                  WHEN EXISTS (SELECT 1 FROM spec_costings c WHERE c.spec_version_id = v.id)
                    OR EXISTS (SELECT 1 FROM spec_qty_breaks b
                               WHERE b.spec_version_id = v.id
                                 AND b.total_cost_per_1000 IS NOT NULL)
                  THEN ${added(changes.costing, "v.costing_outdated")}
                  ELSE v.costing_outdated END,
                route_outdated = CASE
                  WHEN EXISTS (SELECT 1 FROM spec_route_ops o WHERE o.spec_version_id = v.id)
                  THEN ${added(changes.route, "v.route_outdated")}
                  ELSE v.route_outdated END
            WHERE v.id = ${found.versionId}
          `;
      }
      return { before: before.row, changes };
    });

    /**
     * An approved, ordered or superseded version is refused unless `inPlace` (staff with
     * `prices.edit`): then jobs not started follow the change, and what was made or sent out keeps
     * the item as it was (`followItemChange`).
     */
    const update = Effect.fn("SpecRepo.update")(function* (
      input: Sent["updateSpecVersion"],
      inPlace = false,
    ) {
      const found = yield* inPlace ? findUnarchived(input) : findEditable(input);
      yield* checkSeen(found, "design", input.seen);
      const { before, changes } = yield* writeDesign(found, input);
      if (changes.made.length > 0) yield* requireNoSampleBeingMade(found);
      const reason = input.reason?.trim() ?? "";
      const item = itemNumber(found.specNo, found.versionNo);
      if (found.ordered && changes.asks.length > 0 && reason === "") {
        return yield* invalid(
          `${item} has been ordered: give a reason for changing its ${listChanges(changes.asks)}, or raise a new version`,
        );
      }
      yield* followItemChange(sql, { versionId: found.versionId, item, before, changes });
      if (reason !== "" && changes.asks.length > 0) {
        yield* recordEvent(found.specId, "design_changed", {
          note: `${item}, ${listChanges(changes.asks)}: ${reason}`,
        });
      }
      return found.versionId;
    }, saved);

    const raiseVersion = Effect.fn("SpecRepo.raiseVersion")(function* (
      input: Sent["raiseSpecVersion"],
    ) {
      const latest = yield* findUnarchived({ specNo: input.specNo });
      yield* checkSeen(latest, "design", input.seen);
      const versionNo = yield* itemNumbers.nextVersion(latest.specNo);
      const { id: raised } = yield* sql`
              INSERT INTO spec_versions (spec_id, version_no, status, version_reason, created_by,
                                         ${designColumnList})
              SELECT spec_id, ${versionNo}, 'pending', ${input.versionReason}, ${yield* actorId},
                     ${designColumnList}
              FROM spec_versions WHERE id = ${latest.versionId}
              RETURNING id
            `.pipe(readId);
      yield* copyChildren(latest.versionId, raised);
      yield* copyIncreases(latest.versionId, raised, false);
      yield* sql`
              UPDATE specs SET latest_version = ${versionNo} WHERE id = ${latest.specId}
            `;
      if (input.design !== undefined) {
        yield* writeDesign({ versionId: raised, customerCode: latest.customerCode }, input.design);
      }
      return raised;
    }, saved);

    const markChecked = Effect.fn("SpecRepo.markChecked")(function* (
      ref: SpecRef,
      part: "costing" | "route",
    ) {
      const found = yield* findUnarchived(ref);
      yield* sql`
              UPDATE spec_versions SET ${sql.literal(`${part}_outdated`)} = '{}'
              WHERE id = ${found.versionId}
            `;
      return found.versionId;
    }, saved);

    /**
     * Takes off a copy everything that is the first customer's rather than the box's: their
     * references (printed as "Your ref" on every document), what they asked for, and the prices
     * agreed with them.
     */
    const leaveCustomerBehind = Effect.fn("SpecRepo.leaveCustomerBehind")(function* (
      versionId: number,
    ) {
      const [settings] = yield* sql<{ value: unknown }>`
          SELECT value FROM quoting_settings WHERE id = 1
        `;
      const palletPrice = defaultPalletPrice((yield* settingsFrom(settings?.value)).palletPrices);
      yield* sql`
          UPDATE spec_versions
          SET customer_ref = '', alt_ref = '', delivery_address_id = NULL, contact_id = NULL,
              print_ref = '', special_requirements = '', internal_notes = '', external_notes = '',
              pallet_qty_fixed = false, labels_per_pallet = 0, max_pallet_height_16ths = 0,
              pallet_price = CASE WHEN pallet_price IS NULL THEN NULL
                                  ELSE ${palletPrice}::numeric END
          WHERE id = ${versionId}
        `;
      yield* sql`
          UPDATE spec_qty_breaks SET price_fixed = false, min_order_value = NULL
          WHERE spec_version_id = ${versionId}
        `;
      // Another customer's order did not pay for their die and plates.
      const costings = yield* sql<{ inputs: unknown }>`
          SELECT inputs FROM spec_costings WHERE spec_version_id = ${versionId}
        `;
      for (const { inputs } of costings) {
        yield* sql`
            UPDATE spec_costings SET inputs = ${JSON.stringify(withToolingUnpaid(inputs))}::jsonb
            WHERE spec_version_id = ${versionId}
          `;
      }
    });

    const clone = Effect.fn("SpecRepo.clone")(function* (ref: Sent["cloneSpec"]) {
      const source = yield* findVersion(ref);
      const customerCode = ref.customerCode ?? source.customerCode;
      yield* requireCustomer(customerCode);
      const specNo = yield* itemNumbers.next(customerCode);
      const createdBy = yield* actorId;
      const { id: specId } = yield* sql`
              INSERT INTO specs (item_no, customer_code, created_by)
              VALUES (${specNo}, ${customerCode}, ${createdBy})
              RETURNING id
            `.pipe(readId);
      // A copy of an item nobody has checked carries the same unchecked AI data.
      yield* sql`
              UPDATE specs t SET (${sql.literal(AI_COPY_COLUMNS)}) =
                (SELECT ${sql.literal(AI_COPY_COLUMNS)} FROM specs f WHERE f.id = ${source.specId})
              WHERE t.id = ${specId} AND ${source.aiUnreviewed}
            `;
      const { id: versionId } = yield* sql`
              INSERT INTO spec_versions (spec_id, version_no, status, created_by,
                                         ${designColumnList})
              SELECT ${specId}, 1, 'pending', ${createdBy}, ${designColumnList}
              FROM spec_versions WHERE id = ${source.versionId}
              RETURNING id
            `.pipe(readId);
      yield* copyChildren(source.versionId, versionId);
      if (customerCode === source.customerCode) {
        // One already in effect is simply the price a new item starts at.
        yield* copyIncreases(source.versionId, versionId, true);
      } else {
        yield* leaveCustomerBehind(versionId);
        // The increase was not for this customer: they start at today's price.
        yield* sql`
                UPDATE spec_qty_breaks b
                SET price_each = t.price,
                    markup_pct = CASE WHEN b.total_cost_per_1000 > 0
                                      THEN round((t.price / (b.total_cost_per_1000 / 1000) - 1) * 100, 2)
                                      ELSE b.markup_pct END
                FROM spec_qty_breaks sb
                CROSS JOIN LATERAL price_on('spec_break', sb.spec_version_id, sb.seq,
                                            sb.price_each, current_date) t
                WHERE sb.spec_version_id = ${source.versionId}
                  AND b.spec_version_id = ${versionId} AND b.seq = sb.seq
                  AND t.price <> b.price_each
              `;
      }
      const from = itemNumber(source.specNo, source.versionNo);
      yield* recordEvent(specId, "copied_from", {
        other_spec_id: source.specId,
        note: `From ${from}`,
      });
      yield* recordEvent(source.specId, "copied_to", { other_spec_id: specId, note: from });
      return versionId;
    }, saved);

    const writeQtyBreaks = Effect.fn("SpecRepo.setQtyBreaks")(function* (
      ref: Edited,
      breaks: ReadonlyArray<SpecQtyBreakInput>,
      inPlace = false,
    ) {
      if (breaks.length > 10) return yield* invalid("An item has at most 10 quantity breaks");
      const rows: Array<{
        readonly price_each: number | null;
        readonly [column: string]: unknown;
      }> = [];
      for (const [i, b] of breaks.entries()) {
        const previous = breaks[i - 1];
        if (previous && b.quantity <= previous.quantity) {
          return yield* invalid("Break quantities must be unique and ascending");
        }
        if (b.markupPct !== undefined && b.priceEach !== undefined) {
          return yield* invalid(`Break ${b.quantity}: give a markup or a price, not both`);
        }
        const cost = b.totalCostPer1000;
        let markupPct = b.markupPct ?? null;
        let priceEach = b.priceEach ?? null;
        if (cost !== undefined && markupPct !== null) {
          priceEach = round((cost / 1000) * (1 + markupPct / 100), 3);
        } else if (cost !== undefined && cost > 0 && priceEach !== null) {
          markupPct = round((priceEach / (cost / 1000) - 1) * 100, 2);
        }
        if (priceEach !== null && priceEach < 0) {
          return yield* invalid(`Break ${b.quantity}: the markup gives a negative price`);
        }
        rows.push({
          seq: i + 1,
          quantity: b.quantity,
          total_cost_per_1000: cost ?? null,
          markup_pct: markupPct,
          price_each: priceEach,
          price_fixed: b.priceFixed ?? false,
          min_order_value: b.minOrderValue ?? null,
        });
      }
      return yield* Effect.gen(function* () {
        const found = yield* inPlace ? findUnarchived(ref) : findEditable(ref);
        yield* checkSeen(found, "breaks", ref.seen);
        // What approving it asked for still holds: an item on sale has its prices.
        if (
          (found.status === "approved" || found.status === "live") &&
          (rows.length === 0 || rows.some((row) => row.price_each === null))
        ) {
          return yield* invalid(
            `The item is ${found.status}: it needs at least one quantity break, each with a price`,
          );
        }
        // An approved price increase knows a break by its place in the list, so it follows
        // the break's quantity to its new place. A removed break's goes to a place no break
        // has, so that undoing the increase still sees the price is gone.
        yield* sql`
              UPDATE price_increase_changes ch SET seq = coalesce(n.seq, -ch.seq)
              FROM spec_qty_breaks b
              LEFT JOIN unnest(${breaks.map((b) => b.quantity)}::int[])
                WITH ORDINALITY AS n(quantity, seq) ON n.quantity = b.quantity
              WHERE ch.target = 'spec_break' AND ch.spec_version_id = ${found.versionId}
                AND b.spec_version_id = ch.spec_version_id AND b.seq = ch.seq
                AND n.seq IS DISTINCT FROM ch.seq
            `;
        // Saved over rather than replaced, so History shows each old price beside the new.
        yield* sql`
              DELETE FROM spec_qty_breaks
              WHERE spec_version_id = ${found.versionId} AND seq > ${rows.length}
            `;
        const withVersion = rows.map((row) => ({
          spec_version_id: found.versionId,
          ...row,
        }));
        if (Arr.isReadonlyArrayNonEmpty(withVersion)) {
          yield* sql`
                INSERT INTO spec_qty_breaks ${sql.insert(withVersion)}
                ON CONFLICT (spec_version_id, seq) DO UPDATE
                SET quantity = excluded.quantity,
                    total_cost_per_1000 = excluded.total_cost_per_1000,
                    markup_pct = excluded.markup_pct, price_each = excluded.price_each,
                    price_fixed = excluded.price_fixed,
                    min_order_value = excluded.min_order_value
              `;
        }
        return yield* touch(found.versionId);
      }).pipe(atomic(sql));
    });
    /**
     * An approved, ordered or superseded version is refused unless `inPlace` (staff with
     * `prices.edit`).
     */
    const setQtyBreaks = flow(writeQtyBreaks, Effect.flatMap(detail));

    /**
     * In place, at any status: a commercial term like the break prices (docs/departures.md, "An
     * item is edited in place").
     */
    const setMinOrderValues = Effect.fn("SpecRepo.setMinOrderValues")(function* (
      ref: SpecRef,
      minimums: Sent["setSpecMinOrderValues"]["minimums"],
    ) {
      const quantities = minimums.map((m) => m.quantity);
      if (new Set(quantities).size !== quantities.length) {
        return yield* invalid("A break quantity is listed twice");
      }
      return yield* Effect.gen(function* () {
        const found = yield* findUnarchived(ref);
        const existing = yield* sql<{ quantity: number }>`
              SELECT quantity FROM spec_qty_breaks WHERE spec_version_id = ${found.versionId}
              FOR UPDATE
            `;
        const known = new Set(existing.map((b) => b.quantity));
        const unknown = quantities.find((q) => !known.has(q));
        if (unknown !== undefined) return yield* invalid(`There is no ${unknown} break`);
        for (const m of minimums) {
          yield* sql`
                UPDATE spec_qty_breaks SET min_order_value = ${m.minOrderValue}
                WHERE spec_version_id = ${found.versionId} AND quantity = ${m.quantity}
              `;
        }
        return yield* touch(found.versionId);
      }).pipe(saved);
    });

    const setPalletPrice = Effect.fn("SpecRepo.setPalletPrice")(function* (
      ref: SpecRef,
      palletPrice: number | null,
    ) {
      const found = yield* findUnarchived(ref);
      yield* sql`
              UPDATE spec_versions SET pallet_price = ${palletPrice}::numeric
              WHERE id = ${found.versionId}
            `;
      return yield* touch(found.versionId);
    }, saved);

    /**
     * `inPlace` (staff with `prices.edit`) lets an approved or ordered version's route change while
     * a design change has left it out of date.
     */
    const setRoute = Effect.fn("SpecRepo.setRoute")(function* (
      ref: Edited,
      route: ReadonlyArray<SpecRouteOpInput>,
      allowed: RouteAccess = {},
    ) {
      const now = yield* findVersion(ref, true);
      const [was] = yield* sql<{ outdated: boolean; machines: ReadonlyArray<string> }>`
              SELECT cardinality(route_outdated) > 0 AS outdated,
                     ARRAY(SELECT machine_code FROM spec_route_ops
                           WHERE spec_version_id = v.id ORDER BY seq) AS machines
              FROM spec_versions v WHERE v.id = ${now.versionId}
            `;
      const before = was?.machines ?? [];
      const open =
        allowed.anyTime === true ||
        (allowed.inPlace === true && (was?.outdated === true || before.length === 0));
      const found = yield* open ? findUnarchived(ref) : findEditable(ref);
      yield* checkSeen(found, "route", ref.seen);
      yield* writeRoute(found.versionId, route);
      yield* sql`
              UPDATE spec_versions SET route_outdated = '{}'
              WHERE id = ${found.versionId} AND route_outdated <> '{}'
            `;
      const after = [...route].sort((a, b) => a.seq - b.seq).map((op) => op.machineCode);
      if (found.ordered && before.join() !== after.join()) {
        const steps = (codes: ReadonlyArray<string>) => codes.join(", ") || "no steps";
        yield* recordEvent(found.specId, "design_changed", {
          note: `${itemNumber(found.specNo, found.versionNo)}, route: ${steps(before)} to ${steps(after)}`,
        });
      }
      return yield* touch(found.versionId);
    }, saved);

    const writeCharges = Effect.fn("SpecRepo.setCharges")(function* (
      ref: Edited,
      charges: ReadonlyArray<SpecChargeInput>,
      inPlace = false,
    ) {
      const found = yield* inPlace ? findUnarchived(ref) : findEditable(ref);
      yield* checkSeen(found, "charges", ref.seen);
      yield* references.checkAll(
        charges.map((charge) => ["charges.unitCode", "unit", charge.unitCode] as const),
      );
      yield* sql`DELETE FROM spec_charges WHERE spec_version_id = ${found.versionId}`;
      for (const [i, charge] of charges.entries()) {
        const quantities = (charge.amounts ?? []).map((a) => a.quantity);
        if (new Set(quantities).size !== quantities.length) {
          return yield* invalid(
            `Charge ${i + 1} (${charge.description}) has a quantity break twice`,
          );
        }
      }
      const rows: ReadonlyArray<Record<string, unknown>> = charges.map((charge) => ({
        spec_version_id: found.versionId,
        description: charge.description,
        unit_code: charge.unitCode ?? "LOT",
        price: charge.price,
        amounts: JSON.stringify(
          [...(charge.amounts ?? [])]
            .sort((a, b) => a.quantity - b.quantity)
            .map((a) => ({ quantity: a.quantity, amount: a.amount })),
        ),
      }));
      yield* insertRows(sql, "spec_charges", rows);
      return yield* touch(found.versionId);
    }, atomic(sql));
    const setCharges = flow(writeCharges, Effect.flatMap(detail));

    const writeStatus = Effect.fn("SpecRepo.setStatus")(function* (input: Sent["setSpecStatus"]) {
      const found = yield* findUnarchived(input);
      const from = found.status as SpecStatus;
      // Approved already, by a second click or by someone else.
      if (from === "approved" && input.status === "approved" && !input.transferStock) {
        return found.versionId;
      }
      if (!transitions[from].includes(input.status)) {
        return yield* specState(found, `A ${from} item cannot become ${input.status}`);
      }
      if (input.lostReasonCode !== undefined && input.status !== "dead") {
        return yield* invalid("A lost reason is only given when an item becomes dead");
      }
      if (input.transferStock === true && input.status !== "approved") {
        return yield* invalid("Stock is moved to a version only when it is approved");
      }
      yield* references.check("lostReasonCode", "lost_reason", input.lostReasonCode);
      if (found.ordered && (input.status === "pending" || input.status === "unapproved")) {
        return yield* specState(
          found,
          `Item ${itemNumber(found.specNo, found.versionNo)} has been ordered and cannot be reopened; raise a new version`,
        );
      }
      if (input.status === "approved" || input.status === "live") {
        if (found.aiUnreviewed) {
          return yield* specState(
            found,
            `The item was converted by AI and nobody has checked it; check it against its file and mark it checked before it is ${input.status}`,
          );
        }
        const [counts] = yield* sql<{ total: number; unpriced: number }>`
                SELECT count(*)::int AS total, count(*) FILTER (WHERE price_each IS NULL)::int AS unpriced
                FROM spec_qty_breaks WHERE spec_version_id = ${found.versionId}
              `;
        if (!counts || counts.total === 0 || counts.unpriced > 0) {
          return yield* invalid(
            `Every quantity break needs a price before the item is ${input.status}`,
          );
        }
      }
      yield* sql`
              UPDATE spec_versions
              SET status = ${input.status}, lost_reason_code = ${input.lostReasonCode ?? null},
                  updated_at = now()
              WHERE id = ${found.versionId} AND status = ${from}
            `;
      if (input.transferStock === true) {
        const [previous] = yield* sql`
                SELECT id FROM spec_versions
                WHERE spec_id = ${found.specId} AND version_no < ${found.versionNo}
                ORDER BY version_no DESC LIMIT 1
              `.pipe(readIds);
        if (previous) yield* moveVersionStock({ sql, ledger }, previous.id, found.versionId);
      }
      return found.versionId;
    }, atomic(sql));
    const setStatus = flow(writeStatus, Effect.flatMap(detail));

    const moveStock = Effect.fn("SpecRepo.moveStock")(function* (
      input: Sent["moveSpecVersionStock"],
    ) {
      if (input.fromVersionNo === input.toVersionNo) {
        return yield* invalid("Stock moves between two different versions of an item");
      }
      const to = yield* findVersion({ specNo: input.specNo, versionNo: input.toVersionNo }, true);
      const from = yield* findVersion({
        specNo: input.specNo,
        versionNo: input.fromVersionNo,
      });
      yield* requireCurrent(to);
      if (to.status !== "approved" && to.status !== "live") {
        return yield* specState(
          to,
          `Item ${itemNumber(to.specNo, to.versionNo)} is ${to.status}: approve it before stock is moved to it`,
        );
      }
      const moved = yield* moveVersionStock({ sql, ledger }, from.versionId, to.versionId);
      if (moved === 0) {
        return yield* invalid(
          `${itemNumber(from.specNo, from.versionNo)} has no free stock to move`,
        );
      }
      return to.versionId;
    }, saved);

    /**
     * An open order line, works order or purchase order line, or stock, on any version's finished
     * part: moving or archiving the item would strand them.
     */
    const specHeld = sql`
        EXISTS (
          SELECT 1 FROM parts hp JOIN spec_versions hv ON hv.id = hp.spec_version_id
          WHERE hv.spec_id = s.id AND (
            EXISTS (SELECT 1 FROM sales_order_lines l WHERE l.part_id = hp.id AND l.status = 'open')
            OR EXISTS (SELECT 1 FROM works_orders w
                       WHERE w.part_id = hp.id AND w.status IN ('open', 'in_progress'))
            OR EXISTS (SELECT 1 FROM purchase_order_lines pl
                       WHERE pl.part_id = hp.id AND pl.status IN ('open', 'part_received'))
            OR EXISTS (SELECT 1 FROM pallets pa WHERE pa.part_id = hp.id AND pa.quantity > 0)
          )
        )
      `;

    const holdsOf = Effect.fn("SpecRepo.holdsOf")(function* (specId: number) {
      const holds = yield* sql`
          WITH p AS (
            SELECT p.id FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE v.spec_id = ${specId}
          )
          SELECT
            (SELECT count(*)::int FROM sales_order_lines
             WHERE part_id IN (SELECT id FROM p) AND status = 'open') AS "openLines",
            (SELECT count(*)::int FROM works_orders
             WHERE part_id IN (SELECT id FROM p) AND status IN ('open', 'in_progress')) AS "openJobs",
            (SELECT count(*)::int FROM purchase_order_lines
             WHERE part_id IN (SELECT id FROM p) AND status IN ('open', 'part_received'))
              AS "openPurchases",
            (SELECT coalesce(sum(quantity), 0)::float8 FROM pallets
             WHERE part_id IN (SELECT id FROM p) AND quantity > 0) AS stock
        `.pipe(readHolds);
      const reasons = [
        holds.openLines > 0 && plural(holds.openLines, "open order line"),
        holds.openJobs > 0 && plural(holds.openJobs, "open job"),
        holds.openPurchases > 0 && plural(holds.openPurchases, "open purchase order line"),
        holds.stock > 0 && `${holds.stock.toLocaleString("en-CA")} in stock`,
      ];
      return listing(reasons.filter((reason) => reason !== false));
    });

    const recordEvent = Effect.fn("SpecRepo.recordEvent")(function* (
      specId: number,
      kind: SpecEventKind,
      about: Readonly<
        Partial<
          Record<
            "from_customer_code" | "to_customer_code" | "from_item_no" | "to_item_no" | "note",
            string
          >
        >
      > & { readonly other_spec_id?: number } = {},
    ) {
      yield* sql`
          INSERT INTO spec_events ${sql.insert({
            spec_id: specId,
            kind,
            ...about,
            created_by: yield* actorId,
          })}
        `;
    });

    const move = Effect.fn("SpecRepo.move")(function* (input: Sent["moveSpec"]) {
      const found = yield* findVersion({ specNo: input.specNo }, true);
      const key = found.specNo;
      if (found.archived) {
        return yield* itemState(key, "The item is archived; restore it before moving it");
      }
      if (input.customerCode === found.customerCode) {
        return yield* invalid(`Item ${key} already belongs to ${found.customerCode}`);
      }
      yield* requireCustomer(input.customerCode);
      const holds = yield* holdsOf(found.specId);
      if (holds) {
        return yield* itemState(
          key,
          `Item ${key} has ${holds}; finish, cancel or transfer them before moving it`,
        );
      }
      const parts = sql`
              SELECT p.id FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
              WHERE v.spec_id = ${found.specId}
            `;
      yield* sql`
              UPDATE specs SET customer_code = ${input.customerCode} WHERE id = ${found.specId}
            `;
      // The address and contact were the old customer's.
      yield* sql`
              UPDATE spec_versions SET delivery_address_id = NULL, contact_id = NULL
              WHERE spec_id = ${found.specId}
            `;
      // The old customer's price lists stay on file but no longer price an order.
      yield* sql`
              UPDATE customer_prices SET live = false
              WHERE customer_code = ${found.customerCode} AND live AND part_id IN (${parts})
            `;
      yield* sql`
              UPDATE parts SET customer_code = ${input.customerCode} WHERE id IN (${parts})
            `;
      yield* recordEvent(found.specId, "moved", {
        from_customer_code: found.customerCode,
        to_customer_code: input.customerCode,
        note: input.reason?.trim() ?? "",
      });
      return found.versionId;
    }, saved);

    /**
     * The database carries the number to every record that keeps it as text (migration
     * `20270209171135_renumber_items.sql`).
     */
    const renumber = Effect.fn("SpecRepo.renumber")(function* (input: Sent["renumberSpec"]) {
      const newNo = input.newSpecNo.trim().toUpperCase();
      const found = yield* findVersion({ specNo: input.specNo }, true);
      if (found.specNo === newNo) {
        // Sent again after it went through: the old number found the item.
        if (input.specNo !== found.specNo) return found.versionId;
        return yield* invalid(`Item ${found.specNo} already has that number`);
      }
      const versions = yield* sql<{ readonly versionNo: number }>`
              SELECT version_no AS "versionNo" FROM spec_versions WHERE spec_id = ${found.specId}
            `;
      yield* itemNumbers.checkRenumber({
        itemNo: newNo,
        specId: found.specId,
        customerCode: found.customerCode,
        versionNos: versions.map((v) => v.versionNo),
      });
      yield* sql`UPDATE specs SET item_no = ${newNo} WHERE id = ${found.specId}`;
      yield* recordEvent(found.specId, "renumbered", {
        from_item_no: found.specNo,
        to_item_no: newNo,
        note: input.reason?.trim() ?? "",
      });
      return found.versionId;
    }, saved);

    const archive = Effect.fn("SpecRepo.archive")(function* (specNo: string, archived: boolean) {
      const found = yield* findVersion({ specNo }, true);
      if (found.archived === archived) return found.versionId;
      if (archived) {
        const holds = yield* holdsOf(found.specId);
        if (holds) {
          return yield* itemState(
            specNo,
            `Item ${specNo} has ${holds}; it stays current until they are done`,
          );
        }
      }
      yield* sql`UPDATE specs SET archived = ${archived} WHERE id = ${found.specId}`;
      yield* recordEvent(found.specId, archived ? "archived" : "restored");
      return found.versionId;
    }, saved);

    const archiveRows = (cutOff: Sent["previewSpecArchive"], specNos?: ReadonlyArray<string>) =>
      sql`
          SELECT s.item_no AS "specNo", v.version_no AS "versionNo",
                 s.customer_code AS "customerCode", c.name AS "customerName",
                 v.customer_ref AS "customerRef", v.description, v.status,
                 s.created_at::date::text AS "createdOn",
                 o.last_ordered::text AS "lastOrderedOn", ${specHeld} AS held
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          JOIN customers c ON c.code = s.customer_code
          CROSS JOIN LATERAL (
            SELECT max(so.order_date) AS last_ordered
            FROM spec_versions ov
            JOIN parts op ON op.spec_version_id = ov.id
            JOIN sales_order_lines ol ON ol.part_id = op.id
            JOIN sales_orders so ON so.order_no = ol.order_no
            WHERE ov.spec_id = s.id
          ) o
          WHERE ${sql.and(
            given(
              sql`NOT s.archived`,
              sql`s.created_at::date < ${cutOff.notOrderedSince}::date`,
              sql`(o.last_ordered IS NULL OR o.last_ordered < ${cutOff.notOrderedSince}::date)`,
              cutOff.customerCode && sql`s.customer_code = ${cutOff.customerCode}`,
              specNos && sql`s.item_no IN ${sql.in(specNos)}`,
            ),
          )}
          ORDER BY s.customer_code, s.item_no
        `.pipe(readArchiveRows);

    const previewArchive = Effect.fn("SpecRepo.previewArchive")(function* (
      cutOff: Sent["previewSpecArchive"],
    ) {
      const rows = yield* archiveRows(cutOff);
      return new SpecArchivePreview({
        candidates: rows
          .filter((r) => !r.held)
          .map(({ held: _, ...candidate }) => new SpecArchiveCandidate(candidate)),
        held: rows.filter((r) => r.held).length,
      });
    });

    const archiveOld = Effect.fn("SpecRepo.archiveOld")(function* (
      cutOff: Sent["archiveOldSpecs"],
    ) {
      if (cutOff.specNos.length === 0) return [];
      return yield* Effect.gen(function* () {
        const eligible = (yield* archiveRows(cutOff, cutOff.specNos))
          .filter((r) => !r.held)
          .map((r) => r.specNo);
        if (eligible.length === 0) return [];
        const archived = yield* sql`
              UPDATE specs SET archived = true
              WHERE item_no IN ${sql.in(eligible)} AND NOT archived
              RETURNING id, item_no AS "specNo"
            `.pipe(readSpecNos);
        const createdBy = yield* actorId;
        const events = archived.map((row) => ({
          spec_id: row.id,
          kind: "archived",
          note: `Not ordered since ${cutOff.notOrderedSince}`,
          created_by: createdBy,
        }));
        yield* insertRows(sql, "spec_events", events);
        return archived.map((row) => row.specNo).sort();
      }).pipe(atomic(sql));
    });

    const listEvents = Effect.fn("SpecRepo.listEvents")(function* (specNo: string) {
      const found = yield* findVersion({ specNo });
      return yield* sql`
          SELECT e.id, e.kind, e.occurred_at AS "occurredAt", o.item_no AS "otherSpecNo",
                 e.from_customer_code AS "fromCustomerCode",
                 e.to_customer_code AS "toCustomerCode", e.from_item_no AS "fromItemNo",
                 e.to_item_no AS "toItemNo", e.note, said_by(u.name, e.via_ai) AS "byName"
          FROM spec_events e
          LEFT JOIN specs o ON o.id = e.other_spec_id
          LEFT JOIN auth_user u ON u.id = e.created_by
          WHERE e.spec_id = ${found.specId}
          ORDER BY e.occurred_at DESC, e.id DESC
        `.pipe(readEvents);
    });

    /** The one active member of staff `name` names, else whoever is saving the request. */
    const requesterOf = (name: string) => sql`coalesce(
        (SELECT min(u.id) FROM auth_user u
         WHERE u.name = ${name} AND u.name <> ''
           AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
         HAVING count(*) = 1),
        (SELECT u.id FROM auth_user u WHERE u.id = current_setting('rlone.user_id', true)))`;

    const sampleMaking = sql.literal(SAMPLE_MAKING);

    const sampleSelect = sql`
        SELECT sa.id, s.item_no AS "specNo", sa.sample_no AS "sampleNo",
               sa.version_no AS "versionNo", q.quote_no AS "quoteNo",
               q.reference AS "quoteReference",
               coalesce(s.customer_code, q.customer_code) AS "customerCode",
               (SELECT cn.name FROM customers cn
                 WHERE cn.code = coalesce(s.customer_code, q.customer_code)) AS "customerName",
               coalesce(v.customer_ref, q.your_ref, '') AS "customerRef", st.style_no AS "styleNo",
               coalesce(m.grade, bm.grade) AS grade,
               coalesce(v.length_16ths, q.length_16ths, 0) AS "length16ths",
               coalesce(v.width_16ths, q.width_16ths, 0) AS "width16ths",
               coalesce(v.depth_16ths, q.depth_16ths, 0) AS "depth16ths",
               sa.requested_by AS "requestedBy", sa.requested_on::text AS "requestedOn",
               sa.due_on::text AS "dueOn", sa.quantity, sa.notes, sa.status,
               sa.replied_by AS "repliedBy", sa.replied_on::text AS "repliedOn",
               sa.reply_notes AS "replyNotes", sa.sent_on::text AS "sentOn",
               sa.sent_via AS "sentVia", sa.sent_reference AS "sentReference",
               sa.sent_to AS "sentTo",
               CASE WHEN w.wo_no IS NOT NULL THEN json_build_object(
                 'woNo', w.wo_no, 'status', w.status, 'quantity', w.quantity::float8,
                 'dueOn', w.due_on::text, 'madeQty', ${sql.literal(MADE_QTY)},
                 'nextMachineCode', ${sql.literal(NEXT_PLACE)}) END AS job,
               ${sampleMaking} AS making
        FROM spec_samples sa LEFT JOIN specs s ON s.id = sa.spec_id
        LEFT JOIN quotes q ON q.id = sa.quote_id
        LEFT JOIN works_orders w ON w.spec_sample_id = sa.id AND w.status <> 'cancelled'
        LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = sa.version_no
        ${styleAndBoard}
      `;

    const sampleState = (id: number, message: string) => invalidState("SpecSample", id, message);

    const getSample = Effect.fn("SpecRepo.getSample")((id: number) =>
      sql`${sampleSelect} WHERE sa.id = ${id}`.pipe(readSamples, oneOr(notFound("SpecSample", id))),
    );

    const listSamples = Effect.fn("SpecRepo.listSamples")(function* (
      query: Sent["listSpecSamples"],
    ) {
      const page = pageOf(query);
      const where = given(
        query.specNo && sql`s.item_no = ${query.specNo}`,
        query.quoteNo &&
          sql`coalesce(q.family_id, q.id) = (
                SELECT coalesce(f.family_id, f.id) FROM quotes f WHERE f.quote_no = ${query.quoteNo})`,
        query.customerCode &&
          sql`coalesce(s.customer_code, q.customer_code) = ${query.customerCode}`,
        query.status && sql`sa.status = ${query.status}`,
        query.making && sql`${sampleMaking} = ${query.making}`,
      );
      return yield* sql`
          ${sampleSelect} WHERE ${sql.and(where)}
          ORDER BY ${query.making === undefined ? sql`` : sql`sa.due_on NULLS LAST,`} sa.requested_on DESC, sa.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `.pipe(readSamples);
    });

    const createSample = Effect.fn("SpecRepo.createSample")(function* (
      input: Sent["createSpecSample"],
    ) {
      const { specNo, quoteNo } = input;
      if ((specNo === undefined) === (quoteNo === undefined)) {
        return yield* invalid("Say what the sample is of: an item or a quote, one of the two");
      }
      const id = yield* Effect.gen(function* () {
        // A quote's sample: numbered along its versions, and on the item once there is one.
        const quote =
          quoteNo === undefined
            ? undefined
            : (yield* sql`
                    SELECT q.id, coalesce(q.family_id, q.id) AS "familyId", q.reference,
                           q.customer_code AS "customerCode", q.status, s.item_no AS "specNo"
                    FROM quotes q LEFT JOIN specs s ON s.id = q.spec_id
                    WHERE q.quote_no = ${quoteNo} FOR UPDATE OF q
                  `.pipe(readSampleQuotes))[0];
        if (quoteNo !== undefined && quote === undefined) {
          return yield* notFound("Quote", quoteNo);
        }
        if (quote !== undefined) {
          const refuse = (message: string) => invalidState("Quote", quote.reference, message);
          if (quote.customerCode === null) {
            return yield* refuse("Pick the quote's customer before asking for a sample");
          }
          if (quote.status === "lost") {
            return yield* refuse("The quote is lost; reopen it to have a sample made");
          }
        }
        const item = specNo ?? quote?.specNo ?? null;
        const found =
          item === null
            ? null
            : yield* findVersion(
                specNo === undefined ? { specNo: item } : { ...input, specNo: item },
                true,
              );
        if (found?.archived) {
          return yield* specState(found, "The item is archived; restore it to have a sample made");
        }
        const siblings =
          found === null
            ? sql`quote_id IN (SELECT f.id FROM quotes f
                                   WHERE coalesce(f.family_id, f.id) = ${quote!.familyId})`
            : sql`spec_id = ${found.specId}`;
        const sample = yield* sql`
              INSERT INTO spec_samples (spec_id, sample_no, version_no, quote_id, requested_by,
                                        requester_id, requested_on, due_on, quantity, notes)
              SELECT ${found?.specId ?? null}::int, coalesce(max(sample_no), 0) + 1,
                     ${found?.versionNo ?? null}::int, ${quote?.id ?? null}::int,
                     ${input.requestedBy ?? ""}, ${requesterOf(input.requestedBy ?? "")},
                     coalesce(${input.requestedOn ?? null}::date, CURRENT_DATE),
                     ${input.dueOn ?? null}::date, ${input.quantity ?? 0}, ${input.notes ?? ""}
              FROM spec_samples WHERE ${siblings}
              RETURNING id
            `.pipe(readId);
        return sample.id;
      }).pipe(atomic(sql));
      return yield* getSample(id).pipe(Effect.orDie);
    });

    const updateSample = Effect.fn("SpecRepo.updateSample")(function* (
      input: Sent["updateSpecSample"],
    ) {
      const sample = yield* getSample(input.id);
      if (sample.status !== "pending") {
        return yield* sampleState(
          input.id,
          `The sample was already ${sample.status}; only a pending request can be changed`,
        );
      }
      const dueOn = input.dueOn === undefined ? sample.dueOn : input.dueOn;
      const rows = yield* sql`
          UPDATE spec_samples
          SET requested_by = ${input.requestedBy ?? sample.requestedBy},
              requester_id = ${
                input.requestedBy === undefined || input.requestedBy === sample.requestedBy
                  ? sql`requester_id`
                  : requesterOf(input.requestedBy)
              },
              due_on = ${dueOn}::date,
              quantity = ${input.quantity ?? sample.quantity},
              notes = ${input.notes ?? sample.notes}
          WHERE id = ${input.id} AND status = 'pending'
          RETURNING id
        `.pipe(Effect.orDie);
      if (rows.length === 0) {
        return yield* sampleState(
          input.id,
          "The sample was answered meanwhile; only a pending request can be changed",
        );
      }
      return yield* getSample(input.id);
    });

    const replySample = Effect.fn("SpecRepo.replySample")(function* (
      input: Sent["replySpecSample"],
    ) {
      const sample = yield* getSample(input.id);
      if (sample.status !== "pending") {
        return yield* sampleState(input.id, `The sample was already ${sample.status}`);
      }
      yield* sql`
          UPDATE spec_samples
          SET status = ${input.status}, replied_by = ${input.repliedBy ?? ""},
              replied_on = coalesce(${input.repliedOn ?? null}::date, CURRENT_DATE),
              reply_notes = ${input.replyNotes ?? ""}
          WHERE id = ${input.id} AND status = 'pending'
        `.pipe(Effect.orDie);
      return yield* getSample(input.id);
    });

    const sendSample = Effect.fn("SpecRepo.sendSample")(function* (input: Sent["sendSpecSample"]) {
      const sample = yield* getSample(input.id);
      if (input.sentOn !== null) {
        if (sample.job !== null && sample.job.status !== "complete") {
          return yield* sampleState(
            input.id,
            `Job ${sample.job.woNo} is still making the sample; complete it first`,
          );
        }
        if (input.sentOn < sample.requestedOn) {
          return yield* sampleState(
            input.id,
            "The date it was sent is before the sample was asked for",
          );
        }
      }
      yield* sql`
          UPDATE spec_samples
          SET sent_on = ${input.sentOn}::date, sent_via = ${input.sentVia ?? sample.sentVia},
              sent_reference = ${input.sentReference ?? sample.sentReference},
              sent_to = ${input.sentTo ?? sample.sentTo}
          WHERE id = ${input.id}
        `.pipe(Effect.orDie);
      return yield* getSample(input.id);
    });

    const samplePackingSlip = Effect.fn("SpecRepo.samplePackingSlip")(function* (id: number) {
      const sample = yield* getSample(id);
      if (sample.sentOn === null) {
        return yield* sampleState(id, "The sample is not marked as sent yet");
      }
      const [facts] = yield* sql`
          SELECT coalesce(c.name, '') AS "customerName",
                 coalesce(v.description, nullif(q.title, ''), q.description, '') AS description
          FROM spec_samples sa LEFT JOIN specs s ON s.id = sa.spec_id
          LEFT JOIN quotes q ON q.id = sa.quote_id
          LEFT JOIN customers c ON c.code = coalesce(s.customer_code, q.customer_code)
          LEFT JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = sa.version_no
          WHERE sa.id = ${id}
        `.pipe(readSlipFacts);
      return new SamplePackingSlip({ sample, ...facts! });
    });

    const markAiReviewed = Effect.fn("SpecRepo.markAiReviewed")(function* (specNo: string) {
      yield* Effect.gen(function* () {
        const [row] = yield* sql<{
          id: number;
          sourceFile: string | null;
          reviewed: boolean;
        }>`
              SELECT id, ai_source_file AS "sourceFile", ai_reviewed_at IS NOT NULL AS reviewed
              FROM specs WHERE item_no = ${specNo} FOR UPDATE
            `;
        if (!row) return yield* notFound("Spec", specNo);
        if (row.sourceFile === null) {
          return yield* itemState(
            specNo,
            "The item was not converted by AI; there is nothing to check",
          );
        }
        if (row.reviewed) {
          return yield* itemState(specNo, "The item's AI conversion is already checked");
        }
        yield* sql`
              UPDATE specs SET ai_reviewed_at = now(), ai_reviewed_by = ${yield* actorId}
              WHERE id = ${row.id}
            `;
        yield* recordEvent(row.id, "ai_reviewed", {
          note: `Checked against ${row.sourceFile}`,
        });
      }).pipe(atomic(sql));
      return yield* get({ specNo });
    });

    const setOnItem = Effect.fn("SpecRepo.setOnItem")(function* (
      specNo: string,
      columns: Record<string, unknown>,
    ) {
      const updated = yield* sql`
          UPDATE specs SET ${sql.update(columns)} WHERE item_no = ${specNo} RETURNING id
        `.pipe(readIds);
      if (updated.length === 0) return yield* notFound("Spec", specNo);
      return yield* get({ specNo });
    });

    const setPotentialValue = (specNo: string, potentialValue: number | null) =>
      setOnItem(specNo, { potential_value: potentialValue });

    const setCustoms = ({ specNo, hsCode, originCountry }: Sent["setSpecCustoms"]) =>
      setOnItem(specNo, { hs_code: hsCode, origin_country: originCountry });

    const setOrdering = (specNo: string, ordering: ItemOrdering) =>
      setOnItem(specNo, {
        min_order_qty: ordering.minQty,
        reorder_frequency: ordering.reorderFrequency.trim(),
        lead_time_days: ordering.leadTimeDays,
      });

    /**
     * Kept on its entry in the tooling register, matched by number ignoring kind, case and spaces.
     * A reference not in the register is added with just its location; an empty location clears it.
     */
    const setToolLocation = Effect.fn("SpecRepo.setToolLocation")(function* (
      input: Sent["setToolLocation"],
    ) {
      const ref = input.ref.trim();
      const location = input.location.trim();
      const updated = yield* sql`
          UPDATE tooling SET location = ${location}, updated_at = now()
          WHERE kind = ${input.kind} AND condition <> 'retired' AND upper(number) = upper(${ref})
          RETURNING id
        `.pipe(Effect.orDie);
      if (updated.length === 0 && location !== "") {
        yield* sql`
            INSERT INTO tooling (kind, number, location) VALUES (${input.kind}, ${ref}, ${location})
          `.pipe(Effect.orDie);
      }
      return new ToolLocation({ kind: input.kind, ref, location: location || null });
    });

    return {
      list,
      page,
      setPotentialValue,
      setCustoms,
      setOrdering,
      markAiReviewed,
      searchBySize,
      get,
      getWithoutHistory,
      findEditable,
      findUnarchived,
      create,
      update,
      copyIncreases: Effect.fnUntraced(function* (from: VersionOf, to: VersionOf) {
        const [source, copy] = [yield* findVersion(from), yield* findVersion(to)];
        yield* copyIncreases(source.versionId, copy.versionId, false);
      }),
      raiseVersion,
      markChecked,
      moveStock,
      clone,
      setQtyBreaks,
      setMinOrderValues,
      setPalletPrice,
      setRoute,
      setCharges,
      setStatus,
      /**
       * For a caller that makes several saves and has no use for the item after each: reading it
       * back is three or four trips to the database.
       */
      unread: {
        create: writeNew,
        setQtyBreaks: writeQtyBreaks,
        setCharges: writeCharges,
        setStatus: writeStatus,
      },
      move,
      renumber,
      archive,
      previewArchive,
      archiveOld,
      listEvents,
      setToolLocation,
      listSamples,
      getSample,
      createSample,
      updateSample,
      replySample,
      sendSample,
      samplePackingSlip,
    };
  }),
}) {
  static readonly layer = Layer.effect(SpecRepo, SpecRepo.make).pipe(
    Layer.provide(OrderPricing.layer),
  );
}
