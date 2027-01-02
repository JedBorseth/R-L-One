import {
  type AiConversionInput,
  type CurrentUser,
  cleanCombination,
  defaultPalletPrice,
  InvalidState,
  type IsoDate,
  ItemNo,
  type ItemOrdering,
  type ItemPrefixTaken,
  itemNumber,
  listChanges,
  NotFound,
  type PageSpecsInput,
  SamplePackingSlip,
  SPEC_SIZE_TOLERANCE_16THS,
  SpecArchiveCandidate,
  SpecArchivePreview,
  SpecCharge,
  type SpecChargeInput,
  type SpecDesignPatch,
  SpecDetail,
  SpecEvent,
  type SpecEventKind,
  SpecQtyBreak,
  type SpecQtyBreakInput,
  SpecRouteOp,
  type SpecRouteOpInput,
  SpecSample,
  type SpecSampleMaking,
  type SpecSampleStatus,
  SpecSizeMatch,
  type SpecStatus,
  SpecSummary,
  SpecVersionSummary,
  specChanges,
  type specSorts,
  type ToolKind,
  ToolLocation,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { withToolingUnpaid } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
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
import { decodeRows, pageOf, round, selectList, toColumns } from "../estimating/sqlSupport.ts";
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
import { ItemNumbers, References, StockLedger } from "../shared/index.ts";
import { itemFlutes } from "../shared/itemFlutes.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { keysetPage, type ListPageOf, type SortKey, wordKeys } from "../shared/Paging.ts";
import { beforeIncreaseSql } from "../shared/PriceToCome.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { followItemChange, IN_USE } from "./itemChanges.ts";
import { ITEM_GAPS } from "./itemGaps.ts";
import { settlePartition } from "./partitionSheets.ts";
import { priceHistoryOf } from "./priceHistory.ts";
import { SAMPLE_MAKING } from "./sampleSql.ts";
import { usdPricesOf } from "./usdPrices.ts";
import { moveVersionStock } from "./versionStock.ts";

/** Which version a request names: the latest unless `versionNo` is given. */
/** A quote's number, which the item made from it takes. */
export interface QuotedItem {
  readonly itemNo: string;
  readonly versionNo: number;
  /** The quote's number as shown (CPP1001.1). */
  readonly reference: string;
  /** Why the version was raised, in place of "Quote CPP1001.1". */
  readonly reason?: string;
}

export interface SpecRef {
  readonly specNo: string;
  readonly versionNo?: number;
}

/** The part's fingerprint on the screen a save was made from (`SpecDetail.revisions`). */
export interface Seen {
  readonly seen?: string;
}

/** How `pageSpecs` orders each sort; the item number makes every spec unique. */
const itemNoKey: SortKey<SpecSummary> = { sql: "s.item_no", type: "text", value: (r) => r.specNo };
const specSortKeys: Record<(typeof specSorts)[number], ReadonlyArray<SortKey<SpecSummary>>> = {
  specNo: [itemNoKey],
  customer: [...wordKeys<SpecSummary>("c.name", (r) => r.customerName), itemNoKey],
  description: [...wordKeys<SpecSummary>("v.description", (r) => r.description), itemNoKey],
  status: [{ sql: "v.status", type: "text", value: (r) => r.status }, itemNoKey],
  // To the millisecond, as the row carries it.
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

export interface SpecListQuery {
  readonly customerCode?: string;
  readonly status?: SpecStatus;
  readonly search?: string;
  readonly archived?: boolean;
  readonly stockedOnly?: boolean;
  /** Staff email of whoever created the spec. */
  readonly createdBy?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface SpecSizeQuery {
  readonly length16ths: number;
  readonly width16ths: number;
  readonly depth16ths: number;
  readonly tolerance16ths?: number;
  readonly customerCode?: string;
  readonly styleNo?: string;
  readonly includeArchived?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

/** A bulk-archive cut-off: specs created before it and not ordered since. */
export interface ArchiveCutOff {
  readonly notOrderedSince: IsoDate;
  readonly customerCode?: string;
}

export interface SpecMove {
  readonly specNo: string;
  readonly customerCode: string;
  readonly reason?: string;
}

export interface SpecRenumber {
  readonly specNo: string;
  readonly newSpecNo: string;
  readonly reason?: string;
}

export interface SampleListQuery {
  readonly specNo?: string;
  readonly quoteNo?: number;
  readonly customerCode?: string;
  readonly status?: SpecSampleStatus;
  readonly making?: SpecSampleMaking;
  readonly limit?: number;
  readonly offset?: number;
}

export interface SampleRequest {
  /** The item (and its version, else the latest) or the quote it is of: one of the two. */
  readonly specNo?: string;
  readonly versionNo?: number;
  readonly quoteNo?: number;
  readonly requestedBy?: string;
  readonly requestedOn?: IsoDate;
  readonly dueOn?: IsoDate;
  readonly quantity?: number;
  readonly notes?: string;
}

export interface SampleChange {
  readonly id: number;
  readonly requestedBy?: string;
  readonly dueOn?: IsoDate | null;
  readonly quantity?: number;
  readonly notes?: string;
}

export interface SampleReply {
  readonly id: number;
  readonly status: "approved" | "rejected";
  readonly repliedBy?: string;
  readonly repliedOn?: IsoDate;
  readonly replyNotes?: string;
}

export interface SampleSending {
  readonly id: number;
  /** Null: it has not gone. */
  readonly sentOn: IsoDate | null;
  readonly sentVia?: string;
  readonly sentReference?: string;
  readonly sentTo?: string;
}

/** Spec design fields and their `spec_versions` columns. */
const designColumns = {
  customerRef: "customer_ref",
  altRef: "alt_ref",
  description: "description",
  classificationCode: "classification_code",
  deliveryAddressId: "delivery_address_id",
  contactId: "contact_id",
  styleId: "style_id",
  length16ths: "length_16ths",
  width16ths: "width_16ths",
  depth16ths: "depth_16ths",
  joint: "joint",
  closure: "closure",
  glueFlap16ths: "glue_flap_16ths",
  numberOutDeckle: "number_out_deckle",
  numberOutChop: "number_out_chop",
  dieCut: "die_cut",
  dieCutType: "die_cut_type",
  dieRef: "die_ref",
  dieWidth16ths: "die_width_16ths",
  dieLength16ths: "die_length_16ths",
  trimDeckle16ths: "trim_deckle_16ths",
  trimChop16ths: "trim_chop_16ths",
  sheetDeckle16ths: "sheet_deckle_16ths",
  sheetChop16ths: "sheet_chop_16ths",
  orderAcross: "order_across",
  orderAlong: "order_along",
  orderTrimWidth16ths: "order_trim_width_16ths",
  orderTrimLength16ths: "order_trim_length_16ths",
  sheetCustom: "sheet_custom",
  supplierMaterialId: "supplier_material_id",
  stockBoardPartId: "stock_board_part_id",
  boardCombination: "board_combination",
  innerSleeve: "inner_sleeve",
  innerSupplierMaterialId: "inner_supplier_material_id",
  innerStockBoardPartId: "inner_stock_board_part_id",
  innerBlankWidth16ths: "inner_blank_width_16ths",
  innerBlankLength16ths: "inner_blank_length_16ths",
  innerCrossScores16ths: "inner_cross_scores_16ths",
  innerPieces: "inner_pieces",
  blankWidth16ths: "blank_width_16ths",
  blankLength16ths: "blank_length_16ths",
  millScores16ths: "mill_scores_16ths",
  crossScores16ths: "cross_scores_16ths",
  crossReverseScores: "cross_reverse_scores",
  blankManual: "blank_manual",
  scoresManual: "scores_manual",
  sheetManual: "sheet_manual",
  blank2Width16ths: "blank2_width_16ths",
  blank2Length16ths: "blank2_length_16ths",
  numberOutDeckle2: "number_out_deckle2",
  numberOutChop2: "number_out_chop2",
  component2MillScores16ths: "component2_mill_scores_16ths",
  component2CrossScores16ths: "component2_cross_scores_16ths",
  component3MillScores16ths: "component3_mill_scores_16ths",
  component3CrossScores16ths: "component3_cross_scores_16ths",
  piecesPerUnit: "pieces_per_unit",
  pieces2PerUnit: "pieces2_per_unit",
  sheet2Deckle16ths: "sheet2_deckle_16ths",
  sheet2Chop16ths: "sheet2_chop_16ths",
  partitionPieces: "partition_pieces",
  printed: "printed",
  printMethod: "print_method",
  printRef: "print_ref",
  colours: "colours",
  palletTypeCode: "pallet_type_code",
  palletQty: "pallet_qty",
  bundled: "bundled",
  bundleQty: "bundle_qty",
  palletQtyFixed: "pallet_qty_fixed",
  labelsPerPallet: "labels_per_pallet",
  straps: "straps",
  maxPalletHeight16ths: "max_pallet_height_16ths",
  overhang: "overhang",
  shrinkWrap: "shrink_wrap",
  shroud: "shroud",
  handHoles: "hand_holes",
  boughtIn: "bought_in",
  boughtInType: "bought_in_type",
  priceUnitCode: "price_unit_code",
  jobNotes: "job_notes",
  specialRequirements: "special_requirements",
  internalNotes: "internal_notes",
  externalNotes: "external_notes",
} satisfies Record<keyof SpecDesignPatch, string>;

/**
 * Allowed status moves. Approval is the move to approved; a first order makes a spec live;
 * a lost quote is dead and can be revived to pending.
 */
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
  ...(({
    qtyBreaks,
    route,
    charges,
    versions,
    aiConversion,
    lastOrder,
    priceHistory,
    lastPriced,
    usdPrices,
    ...fields
  }) => fields)(SpecDetail.fields),
  ...AiRowFields,
});

const ArchiveRow = Schema.Struct({
  ...SpecArchiveCandidate.fields,
  held: Schema.Boolean,
});

const Holds = Schema.Struct({
  openLines: Schema.Int,
  openJobs: Schema.Int,
  openPurchases: Schema.Int,
  stock: Schema.Number,
});

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

/** "a, b and c". */
const listing = (items: ReadonlyArray<string>) =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

/** The parts of a version a save can say it was made from (`SpecDetail.revisions`). */
type SpecPart = keyof SpecDetail["revisions"];

/**
 * When the rows of a part were written, not what they hold: a fingerprint of prices would let
 * staff who may not see them check a guess.
 */
const rowsWritten = (table: string) =>
  `md5(coalesce((SELECT string_agg(r.xmin::text, ',' ORDER BY r.xmin::text) FROM ${table} r
                 WHERE r.spec_version_id = v.id), ''))`;

/** The fingerprint of each part of `spec_versions v`. */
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

/** A version's lists as JSON columns, for `spec_versions v` of `specs s`. */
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

const SizeMatchRow = Schema.Struct({
  ...SpecSummary.fields,
  difference16ths: Schema.Int,
});

/**
 * When a route may change beyond the latest version nobody has approved or ordered. `inPlace`
 * (who may change an approved item): while it is out of date with the design, or has no steps.
 * `anyTime` (who plans jobs): at any status, since a job already raised keeps its own steps.
 */
export interface RouteAccess {
  readonly inPlace?: boolean;
  readonly anyTime?: boolean;
}

/** An item to create: its design, whose it is, and where it came from. */
type NewItem = SpecDesignPatch & {
  readonly customerCode: string;
  readonly route?: ReadonlyArray<SpecRouteOpInput>;
  /** The number of the quote the item comes from, which it takes. */
  readonly quoted?: QuotedItem;
  /** The item was read from an old file by AI. */
  readonly aiConversion?: AiConversionInput;
  /** Price per pallet; null for no pallet charge, or the last version's when there is one. */
  readonly palletPrice?: number | null;
};

type StatusChange = SpecRef & {
  readonly status: SpecStatus;
  readonly lostReasonCode?: string;
  /** With `approved`: also move the free stock of the version before it to this one. */
  readonly transferStock?: boolean;
};

/** Specs, their versions, prices, routes, charges, status and samples. */
export class SpecRepo extends Context.Service<
  SpecRepo,
  {
    readonly list: (query: SpecListQuery) => Effect.Effect<ReadonlyArray<SpecSummary>>;
    readonly page: (query: PageSpecsInput) => Effect.Effect<ListPageOf<SpecSummary>>;
    readonly searchBySize: (query: SpecSizeQuery) => Effect.Effect<ReadonlyArray<SpecSizeMatch>>;
    readonly get: (ref: SpecRef) => Effect.Effect<SpecDetail, NotFound>;
    /** `get` without the last order and price history, each of which is another trip. */
    readonly getWithoutHistory: (ref: SpecRef) => Effect.Effect<SpecWithoutHistory, NotFound>;
    /**
     * Locks a version for a design change, inside the caller's transaction: the latest
     * version of a current spec, not yet approved and never ordered.
     */
    readonly findEditable: (
      ref: SpecRef,
    ) => Effect.Effect<
      { readonly specId: number; readonly versionId: number; readonly customerCode: string },
      NotFound | InvalidState
    >;
    /** Locks a version for a change in place, at any status: any of a spec not archived. */
    readonly findUnarchived: (
      ref: SpecRef,
    ) => Effect.Effect<
      { readonly specId: number; readonly versionId: number; readonly customerCode: string },
      NotFound | InvalidState
    >;
    readonly create: (
      input: NewItem,
    ) => Effect.Effect<
      SpecDetail,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /**
     * Changes a version's design. An approved, ordered or superseded version is refused unless
     * `inPlace` (staff with `prices.edit`): then jobs not started follow the change, and what
     * was made or sent out keeps the item as it was (`followItemChange`).
     */
    readonly update: (
      input: SpecRef & Seen & { readonly reason?: string } & SpecDesignPatch,
      inPlace?: boolean,
    ) => Effect.Effect<
      SpecDetail,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /** A new pending version copied from the latest, with `design` changed on it. */
    /** Gives a version the approved price increases of the version its breaks were copied from. */
    readonly copyIncreases: (
      from: { readonly specNo: string; readonly versionNo: number },
      to: { readonly specNo: string; readonly versionNo: number },
    ) => Effect.Effect<void, NotFound>;
    readonly raiseVersion: (
      input: Seen & {
        readonly specNo: string;
        readonly versionReason: string;
        readonly design?: SpecDesignPatch;
      },
    ) => Effect.Effect<
      SpecDetail,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /** The costing or the route was checked against what changed, or worked out again. */
    readonly markChecked: (
      ref: SpecRef,
      part: "costing" | "route",
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState>;
    readonly clone: (
      ref: SpecRef & { readonly customerCode?: string },
    ) => Effect.Effect<SpecDetail, NotFound, CurrentUser>;
    /**
     * Replaces a version's quantity breaks. An approved, ordered or superseded version is
     * refused unless `inPlace` (staff with `prices.edit`): prices are commercial terms, so
     * they can change at any status, as the design can.
     */
    readonly setQtyBreaks: (
      ref: SpecRef & Seen,
      breaks: ReadonlyArray<SpecQtyBreakInput>,
      inPlace?: boolean,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState | ValidationFailed>;
    readonly setMinOrderValues: (
      ref: SpecRef,
      minimums: ReadonlyArray<{ readonly quantity: number; readonly minOrderValue: number | null }>,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState | ValidationFailed>;
    /** Sets or clears a version's price per pallet, at any status. */
    readonly setPalletPrice: (
      ref: SpecRef,
      palletPrice: number | null,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState>;
    /**
     * Replaces a version's route. `inPlace` (staff with `prices.edit`) lets an approved or
     * ordered version's change while a design change has left it out of date.
     */
    readonly setRoute: (
      ref: SpecRef & Seen,
      route: ReadonlyArray<SpecRouteOpInput>,
      allowed?: RouteAccess,
    ) => Effect.Effect<
      SpecDetail,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /** Replaces a version's additional charges; `inPlace` as for `setQtyBreaks`. */
    readonly setCharges: (
      ref: SpecRef & Seen,
      charges: ReadonlyArray<SpecChargeInput>,
      inPlace?: boolean,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState | UnknownReference | ValidationFailed>;
    /** Sets or clears the spec's potential value a year (on the spec, every version). */
    readonly setPotentialValue: (
      specNo: string,
      potentialValue: number | null,
    ) => Effect.Effect<SpecDetail, NotFound>;
    /** Sets the item's tariff code and country of origin (`setSpecCustoms`). */
    readonly setCustoms: (input: {
      readonly specNo: string;
      readonly hsCode: string;
      readonly originCountry: string | null;
    }) => Effect.Effect<SpecDetail, NotFound>;
    /** Sets how the item is ordered (`setSpecOrdering`). */
    readonly setOrdering: (
      specNo: string,
      ordering: ItemOrdering,
    ) => Effect.Effect<SpecDetail, NotFound>;
    /** Marks an item converted by AI as checked; recorded in its history. */
    readonly markAiReviewed: (
      specNo: string,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState, CurrentUser>;
    readonly setStatus: (
      ref: StatusChange,
    ) => Effect.Effect<
      SpecDetail,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /**
     * The same saves for a caller that makes several of them and has no use for the item after
     * each: reading it back is three or four statements, and each is a trip to the database.
     */
    readonly unread: {
      readonly create: (
        input: NewItem,
      ) => Effect.Effect<
        { readonly specId: number; readonly specNo: ItemNo; readonly versionNo: number },
        NotFound | InvalidState | UnknownReference | ValidationFailed,
        CurrentUser
      >;
      readonly setQtyBreaks: (
        ref: SpecRef & Seen,
        breaks: ReadonlyArray<SpecQtyBreakInput>,
        inPlace?: boolean,
      ) => Effect.Effect<unknown, NotFound | InvalidState | ValidationFailed>;
      readonly setCharges: (
        ref: SpecRef & Seen,
        charges: ReadonlyArray<SpecChargeInput>,
        inPlace?: boolean,
      ) => Effect.Effect<unknown, NotFound | InvalidState | UnknownReference | ValidationFailed>;
      readonly setStatus: (
        ref: StatusChange,
      ) => Effect.Effect<
        unknown,
        NotFound | InvalidState | UnknownReference | ValidationFailed,
        CurrentUser
      >;
    };
    /**
     * Moves one version's free finished stock to another version of the item, which must be
     * approved or live. Refused when there is none to move.
     */
    readonly moveStock: (input: {
      readonly specNo: string;
      readonly fromVersionNo: number;
      readonly toVersionNo: number;
    }) => Effect.Effect<SpecDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly move: (
      input: SpecMove,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /**
     * Gives the item a new number, every version with it; the database carries it to every
     * record that keeps the number as text (migration `20270209171135_renumber_items.sql`).
     */
    readonly renumber: (
      input: SpecRenumber,
    ) => Effect.Effect<SpecDetail, NotFound | ValidationFailed | ItemPrefixTaken, CurrentUser>;
    readonly archive: (
      specNo: string,
      archived: boolean,
    ) => Effect.Effect<SpecDetail, NotFound | InvalidState, CurrentUser>;
    readonly previewArchive: (cutOff: ArchiveCutOff) => Effect.Effect<SpecArchivePreview>;
    readonly archiveOld: (
      cutOff: ArchiveCutOff & { readonly specNos: ReadonlyArray<string> },
    ) => Effect.Effect<ReadonlyArray<string>, never, CurrentUser>;
    readonly listEvents: (specNo: string) => Effect.Effect<ReadonlyArray<SpecEvent>, NotFound>;
    readonly setToolLocation: (input: {
      readonly kind: ToolKind;
      readonly ref: string;
      readonly location: string;
    }) => Effect.Effect<ToolLocation>;
    readonly listSamples: (query: SampleListQuery) => Effect.Effect<ReadonlyArray<SpecSample>>;
    readonly getSample: (id: number) => Effect.Effect<SpecSample, NotFound>;
    readonly createSample: (
      input: SampleRequest,
    ) => Effect.Effect<SpecSample, NotFound | InvalidState | ValidationFailed>;
    readonly updateSample: (
      input: SampleChange,
    ) => Effect.Effect<SpecSample, NotFound | InvalidState>;
    readonly replySample: (
      input: SampleReply,
    ) => Effect.Effect<SpecSample, NotFound | InvalidState>;
    /** Records when and how a sample went to the customer, or that it has not. */
    readonly sendSample: (
      input: SampleSending,
    ) => Effect.Effect<SpecSample, NotFound | InvalidState>;
    readonly samplePackingSlip: (
      id: number,
    ) => Effect.Effect<SamplePackingSlip, NotFound | InvalidState>;
  }
>()("rl-one/specs/SpecRepo") {
  static readonly layer = Layer.effect(
    SpecRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const itemNumbers = yield* ItemNumbers;
      const routeOps = yield* RouteOps;
      const prices = yield* OrderPricing;
      const ledger = yield* StockLedger;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const decodeRefs = decodeRows(VersionRef);
      const decodeVersions = decodeRows(VersionRow);
      const decodeSummaries = decodeRows(SpecSummary);
      const decodeSizeMatches = decodeRows(SizeMatchRow);
      const decodeSamples = decodeRows(SpecSample);
      const decodeSampleQuotes = decodeRows(
        Schema.Struct({
          id: Schema.Int,
          familyId: Schema.Int,
          reference: Schema.String,
          customerCode: Schema.NullOr(Schema.String),
          status: Schema.String,
          specNo: Schema.NullOr(Schema.String),
          versionNo: Schema.Int,
        }),
      );
      const decodeSlipFacts = Schema.decodeUnknownEffect(
        Schema.Array(Schema.Struct({ customerName: Schema.String, description: Schema.String })),
      );
      const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));
      const decodeCustomers = decodeRows(Schema.Struct({ customerCode: Schema.String }));
      const decodeArchiveRows = decodeRows(ArchiveRow);
      const decodeHolds = decodeRows(Holds);
      const decodeEvents = decodeRows(SpecEvent);
      const decodePlaces = decodeRows(
        Schema.Struct({
          id: Schema.Int,
          customerCode: Schema.String,
          latestVersion: Schema.Int,
          archived: Schema.Boolean,
        }),
      );
      const decodeSpecNos = decodeRows(Schema.Struct({ id: Schema.Int, specNo: ItemNo }));

      const designSelect = sql.literal(selectList("v", designColumns));
      // What a new version or a copy takes from the one before: the design, the pallet price, what
      // its outside work was quoted at, and what its costing and route, copied too, are out of date for.
      const designColumnList = sql.literal(
        [
          ...Object.values(designColumns),
          "pallet_price",
          "outside_work",
          "costing_outdated",
          "route_outdated",
        ].join(", "),
      );

      // -- Reading ----------------------------------------------------------------------

      /**
       * Finds a version; `lock` holds the spec and version rows until the transaction ends.
       * Entering an order on a version locks the same two rows (SalesOrderRepo.placeLine).
       */
      /** The item that had `specNo` before it was renumbered, as a subquery. */
      const formerSpec = (specNo: string) =>
        sql`SELECT spec_id FROM spec_former_item_nos WHERE former_item_no = ${specNo}`;

      const findVersion = Effect.fn("SpecRepo.findVersion")(function* (ref: SpecRef, lock = false) {
        const named = sql`
          FROM specs s
          JOIN spec_versions v
            ON v.spec_id = s.id AND v.version_no = coalesce(${ref.versionNo ?? null}::int, s.latest_version)
          WHERE s.item_no = ${ref.specNo} OR s.id = (${formerSpec(ref.specNo)})
          ORDER BY s.item_no = ${ref.specNo} DESC
          LIMIT 1`;
        const found = decodeRefs(sql`
          SELECT s.id AS "specId", s.item_no AS "specNo", s.customer_code AS "customerCode",
                 s.latest_version AS "latestVersion", s.archived, v.id AS "versionId",
                 v.version_no AS "versionNo", v.status,
                 ${sql.literal(VERSION_ORDERED("v"))} AS ordered,
                 ${sql.literal(aiUnreviewedSql("s"))} AS "aiUnreviewed"
          ${named}
          ${lock ? sql`FOR UPDATE OF s, v` : sql``}
        `);
        // Whether it has been ordered is read again after the lock: the statement that waited
        // for it still sees the parts as they were before an order committed meanwhile. The two can
        // share a trip (`fewerTrips`), as each statement sees what was committed when it starts.
        const orderedNow = (of: Statement.Fragment) =>
          sql<{ id: number; ordered: boolean }>`
            SELECT v.id, ${sql.literal(VERSION_ORDERED("v"))} AS ordered ${of}
          `.pipe(Effect.orDie);
        const [[row], [again]] = lock
          ? yield* Effect.all([found, orderedNow(named)], { concurrency: "unbounded" })
          : [yield* found, []];
        if (!row) {
          const key = itemNumber(ref.specNo, ref.versionNo);
          return yield* new NotFound({ entity: "Spec", key });
        }
        if (!lock) return row;
        // The name can come to mean another version while the lock is waited for.
        const [ordered] =
          again?.id === row.versionId
            ? [again]
            : yield* orderedNow(sql`FROM spec_versions v WHERE v.id = ${row.versionId}`);
        return { ...row, ordered: ordered?.ordered ?? row.ordered };
      });

      /**
       * Locks a version for a design change by staff who may not change one in place: the
       * latest version of a current spec, not yet approved and never ordered.
       */
      const findEditable = Effect.fn("SpecRepo.findEditable")(function* (ref: SpecRef) {
        const found = yield* findVersion(ref, true);
        const key = itemNumber(found.specNo, found.versionNo);
        if (found.archived) {
          return yield* new InvalidState({ entity: "Spec", key, message: "The item is archived" });
        }
        if (found.versionNo !== found.latestVersion) {
          return yield* new InvalidState({
            entity: "Spec",
            key,
            message: `Item ${key} is not the latest version (${itemNumber(found.specNo, found.latestVersion)} is); raise a new version to change it`,
          });
        }
        if (found.ordered) {
          return yield* new InvalidState({
            entity: "Spec",
            key,
            message: `Item ${itemNumber(found.specNo, found.versionNo)} has been ordered; raise a new version to change it`,
          });
        }
        if (found.status === "approved" || found.status === "live") {
          return yield* new InvalidState({
            entity: "Spec",
            key,
            message: `Item ${itemNumber(found.specNo, found.versionNo)} is ${found.status}; make it unapproved or raise a new version to change it`,
          });
        }
        return found;
      });

      /**
       * Locks a version for a change in place (its prices, charges and minimums, and its design
       * for staff with `prices.edit`), at any status: any version of a spec not archived.
       */
      const findUnarchived = Effect.fn("SpecRepo.findUnarchived")(function* (ref: SpecRef) {
        const found = yield* findVersion(ref, true);
        if (found.archived) {
          return yield* new InvalidState({
            entity: "Spec",
            key: itemNumber(found.specNo, found.versionNo),
            message: "The item is archived",
          });
        }
        return found;
      });

      /**
       * Refuses a save made from a screen that shows the part as it was before someone else
       * changed it (`seen`), for a version locked by `findEditable` or `findUnarchived`.
       */
      const checkSeen = Effect.fn("SpecRepo.checkSeen")(function* (
        found: { readonly specNo: string; readonly versionNo: number; readonly versionId: number },
        part: SpecPart,
        seen: string | undefined,
      ) {
        if (seen === undefined) return;
        const [now] = yield* sql<{ revision: string }>`
          SELECT ${sql.literal(REVISION[part])} AS revision
          FROM spec_versions v WHERE v.id = ${found.versionId}
        `.pipe(Effect.orDie);
        if (now?.revision === seen) return;
        return yield* new InvalidState({
          entity: "Spec",
          key: itemNumber(found.specNo, found.versionNo),
          message: `${CHANGED[part]} after you opened this, so yours was not saved; ${
            part === "route"
              ? "note what you changed, close this and make your change again"
              : "what you typed is still here: check it against theirs, then save again"
          }`,
        });
      });

      /** A version with its prices, route, charges and the spec's versions, in one statement. */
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
          const [version] = yield* decodeVersions(Effect.succeed([row]));
          const [qtyBreaks, route, charges, versions] = yield* Effect.all([
            decodeJsonBreaks(row.qtyBreaks),
            decodeJsonRoute(row.route),
            decodeJsonCharges(row.charges),
            decodeJsonVersions(row.versions),
          ]);
          return {
            ...withoutAiColumns(version!),
            aiConversion: aiConversionOf(version!),
            qtyBreaks,
            route,
            charges,
            versions,
          } satisfies SpecWithoutHistory;
        });

      const withHistory = (version: SpecWithoutHistory) =>
        Effect.gen(function* () {
          return new SpecDetail({
            ...version,
            usdPrices: yield* usdPricesOf(sql, prices, version),
            lastOrder: yield* lastOrderOf(sql, version.specNo),
            ...(yield* priceHistoryOf(sql, version.specNo, version.customerCode)),
          });
        });

      const detail = Effect.fn("SpecRepo.detail")(function* (versionId: number) {
        const found = yield* readVersion(sql`v.id = ${versionId}`);
        return found
          ? yield* withHistory(found)
          : yield* Effect.die(new Error(`item version ${versionId} is missing`));
      });

      const getWithoutHistory = Effect.fn("SpecRepo.getWithoutHistory")(function* (ref: SpecRef) {
        // A version asked for by its whole number (CPP1001.1), as it is typed or read out.
        const whole =
          ref.versionNo === undefined ? /^(.+)\.([1-9]\d{0,3})$/.exec(ref.specNo) : null;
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
        if (!found) {
          const key = itemNumber(ref.specNo, ref.versionNo);
          return yield* new NotFound({ entity: "Spec", key });
        }
        return found;
      });

      const get = Effect.fn("SpecRepo.get")(function* (ref: SpecRef) {
        return yield* withHistory(yield* getWithoutHistory(ref));
      });

      /** Finished stock on hand of spec `s`: open pallets of every version's part. */
      const specStock = sql`(
        SELECT coalesce(sum(pa.quantity), 0)::float8
        FROM parts sp JOIN spec_versions sv ON sv.id = sp.spec_version_id
        JOIN pallets pa ON pa.part_id = sp.id AND pa.quantity > 0
        WHERE sv.spec_id = s.id AND sp.kind = 'finished'
      )`;

      /** The catalogue columns of a spec's latest version (`s`, `v`, `c` and board joins). */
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
      const summaryJoins = sql`
        FROM specs s
        JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
        JOIN customers c ON c.code = s.customer_code
        LEFT JOIN styles st ON st.id = v.style_id
        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
        LEFT JOIN materials m ON m.id = sm.material_id
        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
        LEFT JOIN materials bm ON bm.id = bp.material_id
      `;

      /** Specs `s` the member of staff with this email created. */
      const createdBy = (email: string) =>
        sql`s.created_by IN (SELECT u.id FROM auth_user u
                             WHERE lower(u.email) = ${email.toLowerCase()})`;

      const list = Effect.fn("SpecRepo.list")(function* (query: SpecListQuery) {
        const page = pageOf(query);
        const search = query.search?.trim();
        const where = sql.and([
          sql`s.archived = ${query.archived ?? false}`,
          query.customerCode === undefined
            ? sql`true`
            : sql`s.customer_code = ${query.customerCode}`,
          query.status === undefined ? sql`true` : sql`v.status = ${query.status}`,
          query.stockedOnly ? sql`${specStock} > 0` : sql`true`,
          query.createdBy === undefined ? sql`true` : createdBy(query.createdBy),
          !search
            ? sql`true`
            : sql`(item_number(s.item_no, v.version_no) ILIKE ${containsPattern(search)}
                   OR s.spec_no::text LIKE ${startsPattern(search)} OR v.customer_ref ILIKE ${containsPattern(search)}
                   OR v.alt_ref ILIKE ${containsPattern(search)} OR v.die_ref ILIKE ${containsPattern(search)}
                   OR ${containsSized(sql, "v.description", search)}
                   OR ${isSizeTyped(sql, "v", search)})`,
        ]);
        return yield* decodeSummaries(sql`
          ${summaryFrom} ${summaryJoins}
          WHERE ${where}
          ORDER BY s.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `);
      });

      const page = Effect.fn("SpecRepo.page")(function* (query: PageSpecsInput) {
        const search = query.search?.trim();
        const sort = query.sort ?? { by: "created", desc: true };
        const paging = keysetPage(sql, specSortKeys[sort.by], {
          after: query.after,
          limit: query.limit,
          flip: sort.desc,
        });
        const where = sql.and([
          sql`s.archived = ${query.archived ?? false}`,
          query.customerCode === undefined
            ? sql`true`
            : sql`s.customer_code = ${query.customerCode}`,
          query.statuses?.length ? sql`v.status IN ${sql.in(query.statuses)}` : sql`true`,
          query.stockedOnly ? sql`${specStock} > 0` : sql`true`,
          query.createdBy === undefined ? sql`true` : createdBy(query.createdBy),
          query.aiUnreviewed ? sql.literal(aiUnreviewedSql("s")) : sql`true`,
          query.noOriginalQuote
            ? sql`(s.ai_source_file IS NOT NULL AND NOT EXISTS (
                     SELECT 1 FROM attachments a WHERE a.spec_id = s.id AND a.original_quote))`
            : sql`true`,
          !search
            ? sql`true`
            : sql`(item_number(s.item_no, v.version_no) ILIKE ${containsPattern(search)}
                   OR s.spec_no::text LIKE ${startsPattern(search)} OR v.customer_ref ILIKE ${containsPattern(search)}
                   OR v.alt_ref ILIKE ${containsPattern(search)} OR v.die_ref ILIKE ${containsPattern(search)}
                   OR ${containsSized(sql, "v.description", search)}
                   OR ${isSizeTyped(sql, "v", search)}
                   OR ${customerMatches(sql, "s.customer_code", containsPattern(search))})`,
          paging.where ?? sql`true`,
        ]);
        const rows = yield* decodeSummaries(sql`
          ${summaryFrom} ${summaryJoins}
          WHERE ${where}
          ORDER BY ${paging.orderBy}
          LIMIT ${paging.limit}
        `);
        return paging.page(rows);
      });

      const searchBySize = Effect.fn("SpecRepo.searchBySize")(function* (query: SpecSizeQuery) {
        const page = pageOf(query);
        const tolerance = query.tolerance16ths ?? SPEC_SIZE_TOLERANCE_16THS;
        const dl = sql`abs(v.length_16ths - ${query.length16ths}::int)`;
        const dw = sql`abs(v.width_16ths - ${query.width16ths}::int)`;
        const dd = sql`abs(v.depth_16ths - ${query.depth16ths}::int)`;
        // Each size within the tolerance, as a range on the column so an index can serve it.
        const near = (column: string, size: number) =>
          sql`${sql.literal(column)} BETWEEN ${size}::int - ${tolerance}::int
                                       AND ${size}::int + ${tolerance}::int`;
        const where = sql.and([
          near("v.length_16ths", query.length16ths),
          near("v.width_16ths", query.width16ths),
          near("v.depth_16ths", query.depth16ths),
          query.includeArchived ? sql`true` : sql`NOT s.archived`,
          query.customerCode === undefined
            ? sql`true`
            : sql`s.customer_code = ${query.customerCode}`,
          query.styleNo === undefined ? sql`true` : sql`st.style_no = ${query.styleNo}`,
        ]);
        const rows = yield* decodeSizeMatches(sql`
          ${summaryFrom}, (${dl} + ${dw} + ${dd}) AS "difference16ths"
          ${summaryJoins}
          WHERE ${where}
          ORDER BY "difference16ths", s.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `);
        return rows.map(
          ({ difference16ths, ...spec }) =>
            new SpecSizeMatch({ spec: new SpecSummary(spec), difference16ths }),
        );
      });

      // -- Validation -------------------------------------------------------------------

      const requireCustomer = Effect.fn("SpecRepo.requireCustomer")(function* (code: string) {
        const rows = yield* sql`SELECT 1 FROM customers WHERE code = ${code}`.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "Customer", key: code });
      });

      /** The account a row (delivery address, contact) belongs to, or NotFound. */
      const ownerOf = Effect.fn("SpecRepo.ownerOf")(function* (
        entity: "DeliveryAddress" | "Contact",
        id: number,
      ) {
        const table = entity === "DeliveryAddress" ? sql`delivery_addresses` : sql`contacts`;
        const [row] = yield* decodeCustomers(
          sql`SELECT customer_code AS "customerCode" FROM ${table} WHERE id = ${id}`,
        );
        if (!row) return yield* new NotFound({ entity, key: String(id) });
        return row.customerCode;
      });

      const checkStyle = Effect.fn("SpecRepo.checkStyle")(function* (
        id: number | null | undefined,
      ) {
        if (id == null) return;
        const rows = yield* sql`SELECT 1 FROM styles WHERE id = ${id}`.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "Style", key: String(id) });
      });

      const checkSupplierMaterial = Effect.fn("SpecRepo.checkSupplierMaterial")(function* (
        id: number | null | undefined,
      ) {
        if (id == null) return;
        const rows = yield* sql`SELECT 1 FROM supplier_materials WHERE id = ${id}`.pipe(
          Effect.orDie,
        );
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "SupplierMaterial", key: String(id) });
        }
      });

      const checkBoardPart = Effect.fn("SpecRepo.checkBoardPart")(function* (
        id: number | null | undefined,
      ) {
        if (id == null) return;
        const rows = yield* sql<{ kind: string }>`SELECT kind FROM parts WHERE id = ${id}`.pipe(
          Effect.orDie,
        );
        if (rows.length === 0) return yield* new NotFound({ entity: "Part", key: String(id) });
        if (rows[0]!.kind !== "board") {
          return yield* new ValidationFailed({ message: `Part ${id} is not a board part` });
        }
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
        yield* Effect.all(
          [
            checkStyle(input.styleId),
            checkSupplierMaterial(input.supplierMaterialId),
            checkBoardPart(input.stockBoardPartId),
            checkSupplierMaterial(input.innerSupplierMaterialId),
            checkBoardPart(input.innerStockBoardPartId),
          ],
          { concurrency: "unbounded" },
        );
        if (input.deliveryAddressId != null) {
          const owner = yield* ownerOf("DeliveryAddress", input.deliveryAddressId);
          if (owner !== customerCode) {
            return yield* new ValidationFailed({
              message: `Delivery address ${input.deliveryAddressId} is not one of ${customerCode}'s`,
            });
          }
        }
        if (input.contactId != null) {
          const owner = yield* ownerOf("Contact", input.contactId);
          if (owner !== customerCode) {
            return yield* new ValidationFailed({
              message: `Contact ${input.contactId} is not one of ${customerCode}'s`,
            });
          }
        }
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
          `.pipe(Effect.orDie);
        } else {
          const [past] = yield* sql<{ line: number; lines: number }>`
            SELECT r AS line, greatest(cardinality(cross_scores_16ths) - 1, 0) AS lines
            FROM spec_versions, unnest(cross_reverse_scores) r
            WHERE id = ${versionId} AND r >= cardinality(cross_scores_16ths)
            ORDER BY r LIMIT 1
          `.pipe(Effect.orDie);
          if (past) {
            return yield* new ValidationFailed({
              message:
                past.lines === 0
                  ? "Reverse scores are cross score lines, and the item has no cross score lines"
                  : `Reverse score line ${past.line} is past the item's ${past.lines} cross score lines`,
            });
          }
        }
        // Read together, in one trip, and judged in turn below.
        const [twoBoards, [inner], halfSheet, halfDie, , [pieces]] = yield* Effect.all(
          [
            sql`
          SELECT 1 FROM spec_versions
          WHERE id = ${versionId}
            AND supplier_material_id IS NOT NULL AND stock_board_part_id IS NOT NULL
        `.pipe(Effect.orDie),
            sql<{
              innerSleeve: boolean;
              material: number | null;
              part: number | null;
              ownWidth: number;
              ownLength: number;
            }>`
          SELECT inner_sleeve AS "innerSleeve", inner_supplier_material_id AS material,
                 inner_stock_board_part_id AS part,
                 inner_blank_width_16ths AS "ownWidth", inner_blank_length_16ths AS "ownLength"
          FROM spec_versions WHERE id = ${versionId}
        `.pipe(Effect.orDie),
            sql`
          SELECT 1 FROM spec_versions
          WHERE id = ${versionId} AND (sheet_deckle_16ths = 0) <> (sheet_chop_16ths = 0)
        `.pipe(Effect.orDie),
            sql`
          SELECT 1 FROM spec_versions
          WHERE id = ${versionId} AND (die_width_16ths = 0) <> (die_length_16ths = 0)
        `.pipe(Effect.orDie),
            // An item that is not die cut has no die-cut type.
            sql`
          UPDATE spec_versions SET die_cut_type = NULL
          WHERE id = ${versionId} AND NOT die_cut AND die_cut_type IS NOT NULL
        `.pipe(Effect.orDie),
            sql<{
              components: number;
              partition: boolean;
              second: boolean;
              third: boolean;
            }>`
          SELECT (SELECT count(*) FROM style_components sc WHERE sc.style_id = v.style_id)::int
                   AS components,
                 (v.partition_pieces IS NOT NULL) AS partition,
                 (v.blank2_width_16ths > 0 OR v.blank2_length_16ths > 0
                  OR v.number_out_deckle2 > 1 OR v.number_out_chop2 > 1
                  OR cardinality(v.component2_mill_scores_16ths) > 0
                  OR cardinality(v.component2_cross_scores_16ths) > 0) AS second,
                 (cardinality(v.component3_mill_scores_16ths) > 0
                  OR cardinality(v.component3_cross_scores_16ths) > 0) AS third
          FROM spec_versions v WHERE v.id = ${versionId}
        `.pipe(Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        if (twoBoards.length > 0) {
          return yield* new ValidationFailed({
            message: "Board is either a supplier material or a stock board, not both",
          });
        }
        if (inner && inner.ownWidth > 0 !== inner.ownLength > 0) {
          return yield* new ValidationFailed({
            message:
              "The inner sleeve's own size needs both its height and its length, or neither to make it the outer's size",
          });
        }
        if (inner && inner.material !== null && inner.part !== null) {
          return yield* new ValidationFailed({
            message:
              "The inner sleeve's board is either a supplier material or a stock board, not both",
          });
        }
        if (inner && !inner.innerSleeve && (inner.material !== null || inner.part !== null)) {
          return yield* new ValidationFailed({
            message: "Only a laminated item with an inner sleeve has an inner board",
          });
        }
        // The job sheet and board purchasing use an ordered sheet only with both sizes.
        if (halfSheet.length > 0) {
          return yield* new ValidationFailed({
            message: "An ordered sheet has both a width and a length, or neither",
          });
        }
        // A die size likewise (Trello card 101).
        if (halfDie.length > 0) {
          return yield* new ValidationFailed({
            message: "A die size has both a width and a length, or neither",
          });
        }
        // Component 2's and 3's sizes and scores belong to a style with that many components.
        if (pieces?.third && pieces.components < 3) {
          return yield* new ValidationFailed({
            message: "Only an item whose style has three components has component 3 scores",
          });
        }
        // A partition carries its short pieces as component 2 whatever its style (card 121).
        if (pieces?.second && pieces.components < 2 && !pieces.partition) {
          return yield* new ValidationFailed({
            message:
              "Only an item whose style has two or more components has a second component's blank, number out or scores",
          });
        }
        yield* settlePartition(sql, versionId, input);
      });

      const designRow = (input: SpecDesignPatch) => {
        const row = toColumns(input, designColumns);
        if (input.boardCombination !== undefined) {
          const combination = cleanCombination(input.boardCombination);
          row.board_combination = combination === null ? null : JSON.stringify(combination);
        }
        if (input.colours !== undefined) row.colours = [...input.colours];
        if (input.partitionPieces !== undefined) {
          row.partition_pieces =
            input.partitionPieces === null ? null : JSON.stringify(input.partitionPieces);
        }
        if (input.millScores16ths !== undefined) row.mill_scores_16ths = [...input.millScores16ths];
        if (input.crossScores16ths !== undefined) {
          row.cross_scores_16ths = [...input.crossScores16ths];
        }
        if (input.crossReverseScores !== undefined) {
          row.cross_reverse_scores = [...new Set(input.crossReverseScores)].sort((a, b) => a - b);
        }
        for (const key of [
          "component2MillScores16ths",
          "component2CrossScores16ths",
          "component3MillScores16ths",
          "component3CrossScores16ths",
          "innerCrossScores16ths",
        ] as const) {
          const scores = input[key];
          if (scores !== undefined) row[designColumns[key]] = [...scores];
        }
        return row;
      };

      const touch = (versionId: number) =>
        sql`UPDATE spec_versions SET updated_at = now() WHERE id = ${versionId}`.pipe(
          Effect.asVoid,
          Effect.orDie,
        );

      const writeRoute = Effect.fn("SpecRepo.writeRoute")(function* (
        versionId: number,
        route: ReadonlyArray<SpecRouteOpInput>,
      ) {
        const ops = yield* routeOps.resolve(route);
        yield* sql`DELETE FROM spec_route_ops WHERE spec_version_id = ${versionId}`.pipe(
          Effect.orDie,
        );
        const pieces = new Map(route.map((op) => [op.seq, op.piece ?? "outer"]));
        const rows: Array<Record<string, unknown>> = ops.map((op) => ({
          spec_version_id: versionId,
          ...op,
          piece: pieces.get(op.seq) ?? "outer",
        }));
        if (Arr.isReadonlyArrayNonEmpty(rows)) {
          yield* sql`INSERT INTO spec_route_ops ${sql.insert(rows)}`.pipe(Effect.orDie);
        }
      });

      /** Copies breaks, route, charges and kit components from one version to another. */
      const copyChildren = (fromVersionId: number, toVersionId: number) =>
        Effect.all([
          sql`
            INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
                                         markup_pct, price_each, price_fixed, min_order_value)
            SELECT ${toVersionId}, seq, quantity, total_cost_per_1000, markup_pct, price_each,
                   price_fixed, min_order_value
            FROM spec_qty_breaks WHERE spec_version_id = ${fromVersionId}
          `,
          sql`
            INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, operation_code,
                                        setup_minutes, run_speed, operators, outside_process_code,
                                        piece)
            SELECT ${toVersionId}, seq, machine_code, operation_code, setup_minutes, run_speed,
                   operators, outside_process_code, piece
            FROM spec_route_ops WHERE spec_version_id = ${fromVersionId}
          `,
          sql`
            INSERT INTO spec_charges (spec_version_id, description, unit_code, price, amounts)
            SELECT ${toVersionId}, description, unit_code, price, amounts
            FROM spec_charges WHERE spec_version_id = ${fromVersionId} ORDER BY id
          `,
          sql`
            INSERT INTO spec_components (spec_version_id, seq, component_spec_id,
                                         component_part_id, supplier_code, unit_cost,
                                         qty_per_kit, notes, moq, overs_pct, setup_cost)
            SELECT ${toVersionId}, seq, component_spec_id, component_part_id, supplier_code,
                   unit_cost, qty_per_kit, notes, moq, overs_pct, setup_cost
            FROM spec_components WHERE spec_version_id = ${fromVersionId}
          `,
          // The quote-engine inputs the version was costed with (SpecCostingRepo).
          sql`
            INSERT INTO spec_costings (spec_version_id, quote_type, inputs, costed_at, costed_by)
            SELECT ${toVersionId}, quote_type, inputs, costed_at, costed_by
            FROM spec_costings WHERE spec_version_id = ${fromVersionId}
          `,
        ]).pipe(Effect.asVoid, Effect.orDie);

      /**
       * Gives copied breaks the approved price increases of the ones they came from: a break
       * holds its raised price from approval, and only these rows say what it is before the
       * increase's date (`price_on`), or let undo put it back.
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
        `.pipe(Effect.orDie);

      // -- Writing ----------------------------------------------------------------------

      /**
       * The row a new design goes on. An item takes its quote's number; a requote won on an
       * item already made is that item's next version (CPP1001, then CPP1001.1), so it stays
       * current. Without a quote number, or with one that now names another customer's item,
       * the customer's next number.
       */
      const placeItem = Effect.fn("SpecRepo.placeItem")(function* (
        customerCode: string,
        quoted: QuotedItem | undefined,
      ) {
        const [existing] =
          quoted === undefined
            ? []
            : yield* decodePlaces(sql`
                SELECT id, customer_code AS "customerCode", latest_version AS "latestVersion",
                       archived
                FROM specs WHERE item_no = ${quoted.itemNo} FOR UPDATE
              `);
        if (quoted !== undefined && existing?.customerCode === customerCode) {
          // A version raised since the quote was numbered: the won design is the newer one.
          const versionNo =
            quoted.versionNo > existing.latestVersion
              ? quoted.versionNo
              : yield* itemNumbers.nextVersion(quoted.itemNo);
          yield* sql`
            UPDATE specs SET latest_version = ${versionNo}, archived = false
            WHERE id = ${existing.id}
          `.pipe(Effect.orDie);
          if (existing.archived) {
            yield* recordEvent(existing.id, "restored", { note: `Quote ${quoted.reference} won` });
          }
          return { specId: existing.id, itemNo: quoted.itemNo, versionNo, isNew: false };
        }
        const own = quoted !== undefined && existing === undefined;
        const itemNo = own ? quoted.itemNo : yield* itemNumbers.next(customerCode);
        const versionNo = own ? quoted.versionNo : 1;
        const [spec] = yield* decodeIds(sql`
          INSERT INTO specs (item_no, customer_code, latest_version, created_by)
          VALUES (${itemNo}, ${customerCode}, ${versionNo}, ${yield* actorId})
          RETURNING id
        `);
        return { specId: spec!.id, itemNo, versionNo, isNew: true };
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
        return yield* transaction(
          Effect.gen(function* () {
            yield* Effect.all(
              [requireCustomer(input.customerCode), checkDesign(input.customerCode, input)],
              { concurrency: "unbounded" },
            );
            const createdBy = yield* actorId;
            const { specId, itemNo, versionNo, isNew } = yield* placeItem(
              input.customerCode,
              input.quoted,
            );
            if (input.aiConversion !== undefined) {
              yield* sql`
                UPDATE specs SET ${sql.update(aiInsertColumns(input.aiConversion))}
                WHERE id = ${specId}
              `.pipe(Effect.orDie);
            }
            // A requote that says nothing about pallets leaves the item's price as it is.
            const [before] = isNew
              ? []
              : yield* sql<{ price: number | null }>`
                  SELECT pallet_price::float8 AS price FROM spec_versions
                  WHERE spec_id = ${specId} ORDER BY version_no DESC LIMIT 1
                `.pipe(Effect.orDie);
            const [version] = yield* decodeIds(sql`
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
            `);
            const versionId = version!.id;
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
              `.pipe(Effect.orDie);
            }
            return { specId, versionId, specNo: ItemNo.make(itemNo), versionNo };
          }),
        );
      });
      const create = (input: Parameters<typeof writeNew>[0]) =>
        Effect.flatMap(writeNew(input), ({ versionId }) => detail(versionId));

      /** A sample's job is made to the design as it stands, so that holds until it is done. */
      const requireNoSampleBeingMade = Effect.fn("SpecRepo.requireNoSampleBeingMade")(
        function* (found: {
          readonly specNo: string;
          readonly versionId: number;
          readonly versionNo: number;
        }) {
          const [job] = yield* sql<{ woNo: number }>`
          SELECT w.wo_no AS "woNo" FROM works_orders w JOIN parts p ON p.id = w.part_id
          WHERE p.spec_version_id = ${found.versionId} AND w.spec_sample_id IS NOT NULL
            AND w.status IN ('open', 'in_progress')
          ORDER BY w.wo_no LIMIT 1
        `.pipe(Effect.orDie);
          if (job) {
            return yield* new InvalidState({
              entity: "Spec",
              key: itemNumber(found.specNo, found.versionNo),
              message: `Item ${itemNumber(found.specNo, found.versionNo)} is being made as a sample on job ${job.woNo}; finish or cancel that job to change it`,
            });
          }
        },
      );

      /** A version's design as stored, and its whole row as JSON text for `followItemChange`. */
      const designOf = (versionId: number) =>
        sql<{ design: SpecDesignPatch; row: string }>`
          SELECT row_to_json(d) AS design, to_jsonb(sv)::text AS row
          FROM spec_versions sv CROSS JOIN LATERAL (SELECT ${designSelect} FROM spec_versions v
                                                    WHERE v.id = sv.id) d
          WHERE sv.id = ${versionId}
        `.pipe(
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      /** Writes a design onto a locked version, and answers what that changed. */
      const writeDesign = Effect.fn("SpecRepo.writeDesign")(function* (
        found: { readonly versionId: number; readonly customerCode: string },
        input: SpecDesignPatch,
      ) {
        yield* checkDesign(found.customerCode, input);
        const before = yield* designOf(found.versionId);
        if (input.description?.trim() === "" && before.design.description !== "") {
          return yield* new ValidationFailed({ message: "Describe the product" });
        }
        const patch = designRow(input);
        if (Object.keys(patch).length > 0) {
          yield* sql`
            UPDATE spec_versions SET ${sql.update(patch)} WHERE id = ${found.versionId}
          `.pipe(Effect.orDie);
          yield* sql`
            UPDATE parts p SET description = v.description FROM spec_versions v
            WHERE v.id = ${found.versionId} AND p.spec_version_id = v.id
              AND p.description <> v.description
          `.pipe(Effect.orDie);
        }
        yield* touch(found.versionId);
        yield* checkStoredDesign(found.versionId, input);
        const after = yield* designOf(found.versionId);
        const changes = specChanges(before.design, after.design);
        // A costing and a route worked out before the change say so until someone sees to them.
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
          `.pipe(Effect.orDie);
        }
        return { before: before.row, changes };
      });

      const update = Effect.fn("SpecRepo.update")(function* (
        input: SpecRef & Seen & { readonly reason?: string } & SpecDesignPatch,
        inPlace = false,
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* inPlace ? findUnarchived(input) : findEditable(input);
            yield* checkSeen(found, "design", input.seen);
            const { before, changes } = yield* writeDesign(found, input);
            if (changes.made.length > 0) yield* requireNoSampleBeingMade(found);
            const reason = input.reason?.trim() ?? "";
            const item = itemNumber(found.specNo, found.versionNo);
            if (found.ordered && changes.asks.length > 0 && reason === "") {
              return yield* new ValidationFailed({
                message: `${item} has been ordered: give a reason for changing its ${listChanges(changes.asks)}, or raise a new version`,
              });
            }
            yield* followItemChange(sql, { versionId: found.versionId, item, before, changes });
            if (reason !== "" && changes.asks.length > 0) {
              yield* recordEvent(found.specId, "design_changed", {
                note: `${item}, ${listChanges(changes.asks)}: ${reason}`,
              });
            }
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const raiseVersion = Effect.fn("SpecRepo.raiseVersion")(function* (
        input: Seen & {
          readonly specNo: string;
          readonly versionReason: string;
          readonly design?: SpecDesignPatch;
        },
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const latest = yield* findUnarchived({ specNo: input.specNo });
            yield* checkSeen(latest, "design", input.seen);
            const versionNo = yield* itemNumbers.nextVersion(latest.specNo);
            const [version] = yield* decodeIds(sql`
              INSERT INTO spec_versions (spec_id, version_no, status, version_reason, created_by,
                                         ${designColumnList})
              SELECT spec_id, ${versionNo}, 'pending', ${input.versionReason}, ${yield* actorId},
                     ${designColumnList}
              FROM spec_versions WHERE id = ${latest.versionId}
              RETURNING id
            `);
            const raised = version!.id;
            yield* copyChildren(latest.versionId, raised);
            yield* copyIncreases(latest.versionId, raised, false);
            yield* sql`
              UPDATE specs SET latest_version = ${versionNo} WHERE id = ${latest.specId}
            `.pipe(Effect.orDie);
            if (input.design !== undefined) {
              yield* writeDesign(
                { versionId: raised, customerCode: latest.customerCode },
                input.design,
              );
            }
            return raised;
          }),
        );
        return yield* detail(versionId);
      });

      const markChecked = Effect.fn("SpecRepo.markChecked")(function* (
        ref: SpecRef,
        part: "costing" | "route",
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findUnarchived(ref);
            yield* sql`
              UPDATE spec_versions SET ${sql.literal(`${part}_outdated`)} = '{}'
              WHERE id = ${found.versionId}
            `.pipe(Effect.orDie);
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      /**
       * Takes off a copy everything that is the first customer's rather than the box's: their
       * references (printed as "Your ref" on every document), address, contact, artwork and
       * plates, what they asked for, notes written for or about them, the pallet they fixed and
       * the prices agreed with them. What the box is and how it is made stays.
       */
      const leaveCustomerBehind = Effect.fn("SpecRepo.leaveCustomerBehind")(function* (
        versionId: number,
      ) {
        const [settings] = yield* sql<{ value: unknown }>`
          SELECT value FROM quoting_settings WHERE id = 1
        `.pipe(Effect.orDie);
        const palletPrice = defaultPalletPrice((yield* settingsFrom(settings?.value)).palletPrices);
        yield* sql`
          UPDATE spec_versions
          SET customer_ref = '', alt_ref = '', delivery_address_id = NULL, contact_id = NULL,
              print_ref = '', special_requirements = '', internal_notes = '', external_notes = '',
              pallet_qty_fixed = false, labels_per_pallet = 0, max_pallet_height_16ths = 0,
              pallet_price = CASE WHEN pallet_price IS NULL THEN NULL
                                  ELSE ${palletPrice}::numeric END
          WHERE id = ${versionId}
        `.pipe(Effect.orDie);
        yield* sql`
          UPDATE spec_qty_breaks SET price_fixed = false, min_order_value = NULL
          WHERE spec_version_id = ${versionId}
        `.pipe(Effect.orDie);
        // Another customer's order did not pay for their die and plates.
        const costings = yield* sql<{ inputs: unknown }>`
          SELECT inputs FROM spec_costings WHERE spec_version_id = ${versionId}
        `.pipe(Effect.orDie);
        for (const { inputs } of costings) {
          yield* sql`
            UPDATE spec_costings SET inputs = ${JSON.stringify(withToolingUnpaid(inputs))}::jsonb
            WHERE spec_version_id = ${versionId}
          `.pipe(Effect.orDie);
        }
      });

      const clone = Effect.fn("SpecRepo.clone")(function* (
        ref: SpecRef & { readonly customerCode?: string },
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const source = yield* findVersion(ref);
            const customerCode = ref.customerCode ?? source.customerCode;
            yield* requireCustomer(customerCode);
            const specNo = yield* itemNumbers.next(customerCode);
            const createdBy = yield* actorId;
            const [spec] = yield* decodeIds(sql`
              INSERT INTO specs (item_no, customer_code, created_by)
              VALUES (${specNo}, ${customerCode}, ${createdBy})
              RETURNING id
            `);
            // A copy of an item nobody has checked carries the same unchecked AI data.
            yield* sql`
              UPDATE specs t SET (${sql.literal(AI_COPY_COLUMNS)}) =
                (SELECT ${sql.literal(AI_COPY_COLUMNS)} FROM specs f WHERE f.id = ${source.specId})
              WHERE t.id = ${spec!.id} AND ${source.aiUnreviewed}
            `.pipe(Effect.orDie);
            const [version] = yield* decodeIds(sql`
              INSERT INTO spec_versions (spec_id, version_no, status, created_by,
                                         ${designColumnList})
              SELECT ${spec!.id}, 1, 'pending', ${createdBy}, ${designColumnList}
              FROM spec_versions WHERE id = ${source.versionId}
              RETURNING id
            `);
            const versionId = version!.id;
            yield* copyChildren(source.versionId, versionId);
            if (customerCode !== source.customerCode) yield* leaveCustomerBehind(versionId);
            if (customerCode === source.customerCode) {
              // One already in effect is simply the price a new item starts at.
              yield* copyIncreases(source.versionId, versionId, true);
            } else {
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
              `.pipe(Effect.orDie);
            }
            yield* recordEvent(spec!.id, "copied_from", {
              otherSpecId: source.specId,
              note: `From ${itemNumber(source.specNo, source.versionNo)}`,
            });
            yield* recordEvent(source.specId, "copied_to", {
              otherSpecId: spec!.id,
              note: itemNumber(source.specNo, source.versionNo),
            });
            return versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const writeQtyBreaks = Effect.fn("SpecRepo.setQtyBreaks")(function* (
        ref: SpecRef & Seen,
        breaks: ReadonlyArray<SpecQtyBreakInput>,
        inPlace = false,
      ) {
        if (breaks.length > 10) {
          return yield* new ValidationFailed({ message: "An item has at most 10 quantity breaks" });
        }
        const rows: Array<Record<string, unknown>> = [];
        for (const [i, b] of breaks.entries()) {
          const previous = breaks[i - 1];
          if (previous && b.quantity <= previous.quantity) {
            return yield* new ValidationFailed({
              message: "Break quantities must be unique and ascending",
            });
          }
          if (b.markupPct !== undefined && b.priceEach !== undefined) {
            return yield* new ValidationFailed({
              message: `Break ${b.quantity}: give a markup or a price, not both`,
            });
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
            return yield* new ValidationFailed({
              message: `Break ${b.quantity}: the markup gives a negative price`,
            });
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
        return yield* transaction(
          Effect.gen(function* () {
            const found = yield* inPlace ? findUnarchived(ref) : findEditable(ref);
            yield* checkSeen(found, "breaks", ref.seen);
            // What approving it asked for still holds: an item on sale has its prices.
            if (
              (found.status === "approved" || found.status === "live") &&
              (rows.length === 0 || rows.some((row) => row.price_each === null))
            ) {
              return yield* new ValidationFailed({
                message: `The item is ${found.status}: it needs at least one quantity break, each with a price`,
              });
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
            `.pipe(Effect.orDie);
            // Saved over rather than replaced, so History shows each old price beside the new.
            yield* sql`
              DELETE FROM spec_qty_breaks
              WHERE spec_version_id = ${found.versionId} AND seq > ${rows.length}
            `.pipe(Effect.orDie);
            const withVersion: Array<Record<string, unknown>> = rows.map((row) => ({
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
              `.pipe(Effect.orDie);
            }
            yield* touch(found.versionId);
            return found.versionId;
          }),
        );
      });
      const setQtyBreaks = (...of: Parameters<typeof writeQtyBreaks>) =>
        Effect.flatMap(writeQtyBreaks(...of), detail);

      /**
       * Minimum order values in place, at any status: a commercial term like the break
       * prices a customer increase changes (docs/departures.md, "An item is edited
       * in place"). Refused only on an archived spec.
       */
      const setMinOrderValues = Effect.fn("SpecRepo.setMinOrderValues")(function* (
        ref: SpecRef,
        minimums: ReadonlyArray<{
          readonly quantity: number;
          readonly minOrderValue: number | null;
        }>,
      ) {
        const quantities = minimums.map((m) => m.quantity);
        if (new Set(quantities).size !== quantities.length) {
          return yield* new ValidationFailed({ message: "A break quantity is listed twice" });
        }
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findUnarchived(ref);
            const existing = yield* sql<{ quantity: number }>`
              SELECT quantity FROM spec_qty_breaks WHERE spec_version_id = ${found.versionId}
              FOR UPDATE
            `.pipe(Effect.orDie);
            const known = new Set(existing.map((b) => b.quantity));
            const unknown = quantities.find((q) => !known.has(q));
            if (unknown !== undefined) {
              return yield* new ValidationFailed({ message: `There is no ${unknown} break` });
            }
            for (const m of minimums) {
              yield* sql`
                UPDATE spec_qty_breaks SET min_order_value = ${m.minOrderValue}
                WHERE spec_version_id = ${found.versionId} AND quantity = ${m.quantity}
              `.pipe(Effect.orDie);
            }
            yield* touch(found.versionId);
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      /** The price per pallet in place, at any status, as the minimum order values are. */
      const setPalletPrice = Effect.fn("SpecRepo.setPalletPrice")(function* (
        ref: SpecRef,
        palletPrice: number | null,
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findUnarchived(ref);
            yield* sql`
              UPDATE spec_versions SET pallet_price = ${palletPrice}::numeric
              WHERE id = ${found.versionId}
            `.pipe(Effect.orDie);
            yield* touch(found.versionId);
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const setRoute = Effect.fn("SpecRepo.setRoute")(function* (
        ref: SpecRef & Seen,
        route: ReadonlyArray<SpecRouteOpInput>,
        allowed: RouteAccess = {},
      ) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const now = yield* findVersion(ref, true);
            const [was] = yield* sql<{ outdated: boolean; machines: ReadonlyArray<string> }>`
              SELECT cardinality(route_outdated) > 0 AS outdated,
                     ARRAY(SELECT machine_code FROM spec_route_ops
                           WHERE spec_version_id = v.id ORDER BY seq) AS machines
              FROM spec_versions v WHERE v.id = ${now.versionId}
            `.pipe(Effect.orDie);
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
            `.pipe(Effect.orDie);
            const after = [...route].sort((a, b) => a.seq - b.seq).map((op) => op.machineCode);
            if (found.ordered && before.join() !== after.join()) {
              const steps = (codes: ReadonlyArray<string>) => codes.join(", ") || "no steps";
              yield* recordEvent(found.specId, "design_changed", {
                note: `${itemNumber(found.specNo, found.versionNo)}, route: ${steps(before)} to ${steps(after)}`,
              });
            }
            yield* touch(found.versionId);
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const writeCharges = Effect.fn("SpecRepo.setCharges")(function* (
        ref: SpecRef & Seen,
        charges: ReadonlyArray<SpecChargeInput>,
        inPlace = false,
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            const found = yield* inPlace ? findUnarchived(ref) : findEditable(ref);
            yield* checkSeen(found, "charges", ref.seen);
            yield* references.checkAll(
              charges.map((charge) => ["charges.unitCode", "unit", charge.unitCode] as const),
            );
            yield* sql`DELETE FROM spec_charges WHERE spec_version_id = ${found.versionId}`.pipe(
              Effect.orDie,
            );
            for (const [i, charge] of charges.entries()) {
              const quantities = (charge.amounts ?? []).map((a) => a.quantity);
              if (new Set(quantities).size !== quantities.length) {
                return yield* new ValidationFailed({
                  message: `Charge ${i + 1} (${charge.description}) has a quantity break twice`,
                });
              }
            }
            const rows: Array<Record<string, unknown>> = charges.map((charge) => ({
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
            if (Arr.isReadonlyArrayNonEmpty(rows)) {
              yield* sql`INSERT INTO spec_charges ${sql.insert(rows)}`.pipe(Effect.orDie);
            }
            yield* touch(found.versionId);
            return found.versionId;
          }),
        );
      });
      const setCharges = (...of: Parameters<typeof writeCharges>) =>
        Effect.flatMap(writeCharges(...of), detail);

      const writeStatus = Effect.fn("SpecRepo.setStatus")(function* (
        input: SpecRef & {
          readonly status: SpecStatus;
          readonly lostReasonCode?: string;
          readonly transferStock?: boolean;
        },
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            const found = yield* findVersion(input, true);
            const key = itemNumber(found.specNo, found.versionNo);
            if (found.archived) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: "The item is archived",
              });
            }
            const from = found.status as SpecStatus;
            // Approved already, by a second click or by someone else: what was asked for is done.
            if (from === "approved" && input.status === "approved" && !input.transferStock) {
              return found.versionId;
            }
            if (!transitions[from].includes(input.status)) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: `A ${from} item cannot become ${input.status}`,
              });
            }
            if (input.lostReasonCode !== undefined && input.status !== "dead") {
              return yield* new ValidationFailed({
                message: "A lost reason is only given when an item becomes dead",
              });
            }
            if (input.transferStock === true && input.status !== "approved") {
              return yield* new ValidationFailed({
                message: "Stock is moved to a version only when it is approved",
              });
            }
            yield* references.check("lostReasonCode", "lost_reason", input.lostReasonCode);
            if (found.ordered && (input.status === "pending" || input.status === "unapproved")) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: `Item ${itemNumber(found.specNo, found.versionNo)} has been ordered and cannot be reopened; raise a new version`,
              });
            }
            if ((input.status === "approved" || input.status === "live") && found.aiUnreviewed) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: `The item was converted by AI and nobody has checked it; check it against its file and mark it checked before it is ${input.status}`,
              });
            }
            if (input.status === "approved" || input.status === "live") {
              const [counts] = yield* sql<{ total: number; unpriced: number }>`
                SELECT count(*)::int AS total, count(*) FILTER (WHERE price_each IS NULL)::int AS unpriced
                FROM spec_qty_breaks WHERE spec_version_id = ${found.versionId}
              `.pipe(Effect.orDie);
              if (!counts || counts.total === 0 || counts.unpriced > 0) {
                return yield* new ValidationFailed({
                  message: `Every quantity break needs a price before the item is ${input.status}`,
                });
              }
            }
            yield* sql`
              UPDATE spec_versions
              SET status = ${input.status}, lost_reason_code = ${input.lostReasonCode ?? null},
                  updated_at = now()
              WHERE id = ${found.versionId} AND status = ${from}
            `.pipe(Effect.orDie);
            if (input.transferStock === true) {
              // The version it replaces: the one before it.
              const [previous] = yield* decodeIds(sql`
                SELECT id FROM spec_versions
                WHERE spec_id = ${found.specId} AND version_no < ${found.versionNo}
                ORDER BY version_no DESC LIMIT 1
              `);
              if (previous) yield* moveVersionStock({ sql, ledger }, previous.id, found.versionId);
            }
            return found.versionId;
          }),
        );
      });
      const setStatus = (...of: Parameters<typeof writeStatus>) =>
        Effect.flatMap(writeStatus(...of), detail);

      const moveStock = Effect.fn("SpecRepo.moveStock")(function* (input: {
        readonly specNo: string;
        readonly fromVersionNo: number;
        readonly toVersionNo: number;
      }) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            if (input.fromVersionNo === input.toVersionNo) {
              return yield* new ValidationFailed({
                message: "Stock moves between two different versions of an item",
              });
            }
            // The version moved to is locked as an order on it locks it (`findVersion`).
            const to = yield* findVersion(
              { specNo: input.specNo, versionNo: input.toVersionNo },
              true,
            );
            const from = yield* findVersion({
              specNo: input.specNo,
              versionNo: input.fromVersionNo,
            });
            if (to.archived) {
              return yield* new InvalidState({
                entity: "Spec",
                key: itemNumber(to.specNo, to.versionNo),
                message: "The item is archived",
              });
            }
            if (to.status !== "approved" && to.status !== "live") {
              return yield* new InvalidState({
                entity: "Spec",
                key: itemNumber(to.specNo, to.versionNo),
                message: `Item ${itemNumber(to.specNo, to.versionNo)} is ${to.status}: approve it before stock is moved to it`,
              });
            }
            const moved = yield* moveVersionStock({ sql, ledger }, from.versionId, to.versionId);
            if (moved === 0) {
              return yield* new ValidationFailed({
                message: `${itemNumber(from.specNo, from.versionNo)} has no free stock to move`,
              });
            }
            return to.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      // -- Clean-up: move, archive, history ---------------------------------------------

      /**
       * True when spec `s` is in use: an open order line, works order or purchase order
       * line, or stock, on any version's finished part. Moving or archiving it would strand
       * them.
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

      /** What holds a spec in use, in words ("1 open order line and 500 in stock"). */
      const holdsOf = Effect.fn("SpecRepo.holdsOf")(function* (specId: number) {
        const [holds] = yield* decodeHolds(sql`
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
        `);
        const h = holds!;
        const reasons: Array<string> = [];
        if (h.openLines > 0) reasons.push(plural(h.openLines, "open order line"));
        if (h.openJobs > 0) reasons.push(plural(h.openJobs, "open job"));
        if (h.openPurchases > 0) reasons.push(plural(h.openPurchases, "open purchase order line"));
        if (h.stock > 0) reasons.push(`${h.stock.toLocaleString("en-CA")} in stock`);
        return listing(reasons);
      });

      const recordEvent = Effect.fn("SpecRepo.recordEvent")(function* (
        specId: number,
        kind: SpecEventKind,
        fields: {
          readonly otherSpecId?: number;
          readonly fromCustomerCode?: string;
          readonly toCustomerCode?: string;
          readonly fromItemNo?: string;
          readonly toItemNo?: string;
          readonly note?: string;
        } = {},
      ) {
        yield* sql`
          INSERT INTO spec_events ${sql.insert({
            spec_id: specId,
            kind,
            other_spec_id: fields.otherSpecId ?? null,
            from_customer_code: fields.fromCustomerCode ?? null,
            to_customer_code: fields.toCustomerCode ?? null,
            from_item_no: fields.fromItemNo ?? null,
            to_item_no: fields.toItemNo ?? null,
            note: fields.note ?? "",
            created_by: yield* actorId,
          })}
        `.pipe(Effect.orDie);
      });

      const move = Effect.fn("SpecRepo.move")(function* (input: SpecMove) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findVersion({ specNo: input.specNo }, true);
            const key = found.specNo;
            if (found.archived) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: "The item is archived; restore it before moving it",
              });
            }
            if (input.customerCode === found.customerCode) {
              return yield* new ValidationFailed({
                message: `Item ${key} already belongs to ${found.customerCode}`,
              });
            }
            yield* requireCustomer(input.customerCode);
            const holds = yield* holdsOf(found.specId);
            if (holds) {
              return yield* new InvalidState({
                entity: "Spec",
                key,
                message: `Item ${key} has ${holds}; finish, cancel or transfer them before moving it`,
              });
            }
            const parts = sql`
              SELECT p.id FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
              WHERE v.spec_id = ${found.specId}
            `;
            yield* sql`
              UPDATE specs SET customer_code = ${input.customerCode} WHERE id = ${found.specId}
            `.pipe(Effect.orDie);
            // The address and contact were the old customer's.
            yield* sql`
              UPDATE spec_versions SET delivery_address_id = NULL, contact_id = NULL
              WHERE spec_id = ${found.specId}
            `.pipe(Effect.orDie);
            // The old customer's price lists stay on file but no longer price an order.
            yield* sql`
              UPDATE customer_prices SET live = false
              WHERE customer_code = ${found.customerCode} AND live AND part_id IN (${parts})
            `.pipe(Effect.orDie);
            yield* sql`
              UPDATE parts SET customer_code = ${input.customerCode} WHERE id IN (${parts})
            `.pipe(Effect.orDie);
            yield* recordEvent(found.specId, "moved", {
              fromCustomerCode: found.customerCode,
              toCustomerCode: input.customerCode,
              note: input.reason?.trim() ?? "",
            });
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const renumber = Effect.fn("SpecRepo.renumber")(function* (input: SpecRenumber) {
        const newNo = input.newSpecNo.trim().toUpperCase();
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findVersion({ specNo: input.specNo }, true);
            if (found.specNo === newNo) {
              // Sent again after it went through: the old number found the item.
              if (input.specNo !== found.specNo) return found.versionId;
              return yield* new ValidationFailed({
                message: `Item ${found.specNo} already has that number`,
              });
            }
            const versions = yield* sql<{ readonly versionNo: number }>`
              SELECT version_no AS "versionNo" FROM spec_versions WHERE spec_id = ${found.specId}
            `.pipe(Effect.orDie);
            yield* itemNumbers.checkRenumber({
              itemNo: newNo,
              specId: found.specId,
              customerCode: found.customerCode,
              versionNos: versions.map((v) => v.versionNo),
            });
            yield* sql`UPDATE specs SET item_no = ${newNo} WHERE id = ${found.specId}`.pipe(
              Effect.orDie,
            );
            yield* recordEvent(found.specId, "renumbered", {
              fromItemNo: found.specNo,
              toItemNo: newNo,
              note: input.reason?.trim() ?? "",
            });
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      const archive = Effect.fn("SpecRepo.archive")(function* (specNo: string, archived: boolean) {
        const versionId = yield* transaction(
          Effect.gen(function* () {
            const found = yield* findVersion({ specNo }, true);
            if (found.archived === archived) return found.versionId;
            if (archived) {
              const holds = yield* holdsOf(found.specId);
              if (holds) {
                return yield* new InvalidState({
                  entity: "Spec",
                  key: specNo,
                  message: `Item ${specNo} has ${holds}; it stays current until they are done`,
                });
              }
            }
            yield* sql`UPDATE specs SET archived = ${archived} WHERE id = ${found.specId}`.pipe(
              Effect.orDie,
            );
            yield* recordEvent(found.specId, archived ? "archived" : "restored");
            return found.versionId;
          }),
        );
        return yield* detail(versionId);
      });

      /** Current specs created before the cut-off and not ordered since, with `held`. */
      const archiveRows = (cutOff: ArchiveCutOff, specNos?: ReadonlyArray<string>) =>
        decodeArchiveRows(sql`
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
          WHERE ${sql.and([
            sql`NOT s.archived`,
            sql`s.created_at::date < ${cutOff.notOrderedSince}::date`,
            sql`(o.last_ordered IS NULL OR o.last_ordered < ${cutOff.notOrderedSince}::date)`,
            cutOff.customerCode === undefined
              ? sql`true`
              : sql`s.customer_code = ${cutOff.customerCode}`,
            specNos === undefined ? sql`true` : sql`s.item_no IN ${sql.in(specNos)}`,
          ])}
          ORDER BY s.customer_code, s.item_no
        `);

      const previewArchive = Effect.fn("SpecRepo.previewArchive")(function* (
        cutOff: ArchiveCutOff,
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
        cutOff: ArchiveCutOff & { readonly specNos: ReadonlyArray<string> },
      ) {
        if (cutOff.specNos.length === 0) return [];
        return yield* transaction(
          Effect.gen(function* () {
            const eligible = (yield* archiveRows(cutOff, cutOff.specNos))
              .filter((r) => !r.held)
              .map((r) => r.specNo);
            if (eligible.length === 0) return [];
            const archived = yield* decodeSpecNos(sql`
              UPDATE specs SET archived = true
              WHERE item_no IN ${sql.in(eligible)} AND NOT archived
              RETURNING id, item_no AS "specNo"
            `);
            const createdBy = yield* actorId;
            const events: Array<Record<string, unknown>> = archived.map((row) => ({
              spec_id: row.id,
              kind: "archived",
              note: `Not ordered since ${cutOff.notOrderedSince}`,
              created_by: createdBy,
            }));
            if (Arr.isReadonlyArrayNonEmpty(events)) {
              yield* sql`INSERT INTO spec_events ${sql.insert(events)}`.pipe(Effect.orDie);
            }
            return archived.map((row) => row.specNo).sort();
          }),
        );
      });

      const listEvents = Effect.fn("SpecRepo.listEvents")(function* (specNo: string) {
        const found = yield* findVersion({ specNo });
        return yield* decodeEvents(sql`
          SELECT e.id, e.kind, e.occurred_at AS "occurredAt", o.item_no AS "otherSpecNo",
                 e.from_customer_code AS "fromCustomerCode",
                 e.to_customer_code AS "toCustomerCode", e.from_item_no AS "fromItemNo",
                 e.to_item_no AS "toItemNo", e.note, said_by(u.name, e.via_ai) AS "byName"
          FROM spec_events e
          LEFT JOIN specs o ON o.id = e.other_spec_id
          LEFT JOIN auth_user u ON u.id = e.created_by
          WHERE e.spec_id = ${found.specId}
          ORDER BY e.occurred_at DESC, e.id DESC
        `);
      });

      // -- Samples ----------------------------------------------------------------------

      /**
       * Who to tell when a sample is made: the one active member of staff `name` names, else
       * whoever is saving the request.
       */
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
        LEFT JOIN styles st ON st.id = v.style_id
        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
        LEFT JOIN materials m ON m.id = sm.material_id
        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
        LEFT JOIN materials bm ON bm.id = bp.material_id
      `;

      const getSample = Effect.fn("SpecRepo.getSample")(function* (id: number) {
        const [sample] = yield* decodeSamples(sql`${sampleSelect} WHERE sa.id = ${id}`);
        if (!sample) return yield* new NotFound({ entity: "SpecSample", key: String(id) });
        return sample;
      });

      const listSamples = Effect.fn("SpecRepo.listSamples")(function* (query: SampleListQuery) {
        const page = pageOf(query);
        const where = sql.and([
          query.specNo === undefined ? sql`true` : sql`s.item_no = ${query.specNo}`,
          query.quoteNo === undefined
            ? sql`true`
            : sql`coalesce(q.family_id, q.id) = (
                SELECT coalesce(f.family_id, f.id) FROM quotes f WHERE f.quote_no = ${query.quoteNo})`,
          query.customerCode === undefined
            ? sql`true`
            : sql`coalesce(s.customer_code, q.customer_code) = ${query.customerCode}`,
          query.status === undefined ? sql`true` : sql`sa.status = ${query.status}`,
          query.making === undefined ? sql`true` : sql`${sampleMaking} = ${query.making}`,
        ]);
        return yield* decodeSamples(sql`
          ${sampleSelect} WHERE ${where}
          ORDER BY ${query.making === undefined ? sql`` : sql`sa.due_on NULLS LAST,`} sa.requested_on DESC, sa.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `);
      });

      const createSample = Effect.fn("SpecRepo.createSample")(function* (input: SampleRequest) {
        const { specNo, quoteNo } = input;
        if ((specNo === undefined) === (quoteNo === undefined)) {
          return yield* new ValidationFailed({
            message: "Say what the sample is of: an item or a quote, one of the two",
          });
        }
        const id = yield* transaction(
          Effect.gen(function* () {
            // A quote's sample: numbered along its versions, and on the item once there is one.
            const quote =
              quoteNo === undefined
                ? undefined
                : (yield* decodeSampleQuotes(sql`
                    SELECT q.id, coalesce(q.family_id, q.id) AS "familyId", q.reference,
                           q.customer_code AS "customerCode", q.status, s.item_no AS "specNo",
                           q.item_version AS "versionNo"
                    FROM quotes q LEFT JOIN specs s ON s.id = q.spec_id
                    WHERE q.quote_no = ${quoteNo} FOR UPDATE OF q
                  `))[0];
            if (quoteNo !== undefined && quote === undefined) {
              return yield* new NotFound({ entity: "Quote", key: String(quoteNo) });
            }
            if (quote !== undefined) {
              const refuse = (message: string) =>
                new InvalidState({ entity: "Quote", key: quote.reference, message });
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
              return yield* new InvalidState({
                entity: "Spec",
                key: itemNumber(found.specNo, found.versionNo),
                message: "The item is archived; restore it to have a sample made",
              });
            }
            const siblings =
              found === null
                ? sql`quote_id IN (SELECT f.id FROM quotes f
                                   WHERE coalesce(f.family_id, f.id) = ${quote!.familyId})`
                : sql`spec_id = ${found.specId}`;
            const [row] = yield* decodeIds(sql`
              INSERT INTO spec_samples (spec_id, sample_no, version_no, quote_id, requested_by,
                                        requester_id, requested_on, due_on, quantity, notes)
              SELECT ${found?.specId ?? null}::int, coalesce(max(sample_no), 0) + 1,
                     ${found?.versionNo ?? null}::int, ${quote?.id ?? null}::int,
                     ${input.requestedBy ?? ""}, ${requesterOf(input.requestedBy ?? "")},
                     coalesce(${input.requestedOn ?? null}::date, CURRENT_DATE),
                     ${input.dueOn ?? null}::date, ${input.quantity ?? 0}, ${input.notes ?? ""}
              FROM spec_samples WHERE ${siblings}
              RETURNING id
            `);
            return row!.id;
          }),
        );
        return yield* getSample(id).pipe(Effect.orDie);
      });

      const updateSample = Effect.fn("SpecRepo.updateSample")(function* (input: SampleChange) {
        const sample = yield* getSample(input.id);
        if (sample.status !== "pending") {
          return yield* new InvalidState({
            entity: "SpecSample",
            key: String(input.id),
            message: `The sample was already ${sample.status}; only a pending request can be changed`,
          });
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
          return yield* new InvalidState({
            entity: "SpecSample",
            key: String(input.id),
            message: "The sample was answered meanwhile; only a pending request can be changed",
          });
        }
        return yield* getSample(input.id);
      });

      const replySample = Effect.fn("SpecRepo.replySample")(function* (input: SampleReply) {
        const sample = yield* getSample(input.id);
        if (sample.status !== "pending") {
          return yield* new InvalidState({
            entity: "SpecSample",
            key: String(input.id),
            message: `The sample was already ${sample.status}`,
          });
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

      const sampleState = (id: number, message: string) =>
        new InvalidState({ entity: "SpecSample", key: String(id), message });

      const sendSample = Effect.fn("SpecRepo.sendSample")(function* (input: SampleSending) {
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
        `.pipe(Effect.flatMap(decodeSlipFacts), Effect.orDie);
        return new SamplePackingSlip({ sample, ...facts! });
      });

      const markAiReviewed = Effect.fn("SpecRepo.markAiReviewed")(function* (specNo: string) {
        yield* transaction(
          Effect.gen(function* () {
            const [row] = yield* sql<{
              id: number;
              sourceFile: string | null;
              reviewed: boolean;
            }>`
              SELECT id, ai_source_file AS "sourceFile", ai_reviewed_at IS NOT NULL AS reviewed
              FROM specs WHERE item_no = ${specNo} FOR UPDATE
            `.pipe(Effect.orDie);
            if (!row) return yield* new NotFound({ entity: "Spec", key: specNo });
            if (row.sourceFile === null) {
              return yield* new InvalidState({
                entity: "Spec",
                key: specNo,
                message: "The item was not converted by AI; there is nothing to check",
              });
            }
            if (row.reviewed) {
              return yield* new InvalidState({
                entity: "Spec",
                key: specNo,
                message: "The item's AI conversion is already checked",
              });
            }
            yield* sql`
              UPDATE specs SET ai_reviewed_at = now(), ai_reviewed_by = ${yield* actorId}
              WHERE id = ${row.id}
            `.pipe(Effect.orDie);
            yield* recordEvent(row.id, "ai_reviewed", {
              note: `Checked against ${row.sourceFile}`,
            });
          }),
        );
        return yield* get({ specNo });
      });

      const setPotentialValue = Effect.fn("SpecRepo.setPotentialValue")(function* (
        specNo: string,
        potentialValue: number | null,
      ) {
        const updated = yield* decodeIds(sql`
          UPDATE specs SET potential_value = ${potentialValue}
          WHERE item_no = ${specNo} RETURNING id
        `);
        if (updated.length === 0) {
          return yield* new NotFound({ entity: "Spec", key: specNo });
        }
        return yield* get({ specNo });
      });

      const setCustoms = Effect.fn("SpecRepo.setCustoms")(function* (input: {
        readonly specNo: string;
        readonly hsCode: string;
        readonly originCountry: string | null;
      }) {
        const updated = yield* decodeIds(sql`
          UPDATE specs SET hs_code = ${input.hsCode}, origin_country = ${input.originCountry}
          WHERE item_no = ${input.specNo} RETURNING id
        `);
        if (updated.length === 0) {
          return yield* new NotFound({ entity: "Spec", key: input.specNo });
        }
        return yield* get({ specNo: input.specNo });
      });

      const setOrdering = Effect.fn("SpecRepo.setOrdering")(function* (
        specNo: string,
        ordering: ItemOrdering,
      ) {
        const updated = yield* decodeIds(sql`
          UPDATE specs SET min_order_qty = ${ordering.minQty},
                 reorder_frequency = ${ordering.reorderFrequency.trim()},
                 lead_time_days = ${ordering.leadTimeDays}
          WHERE item_no = ${specNo} RETURNING id
        `);
        if (updated.length === 0) return yield* new NotFound({ entity: "Spec", key: specNo });
        return yield* get({ specNo });
      });

      /**
       * Where a die or plate is kept, kept on its entry in the tooling register (matched by
       * number as the register matches specs: kind, case and spaces ignored). A reference not
       * in the register is added to it with just its location; an empty location clears it.
       */
      const setToolLocation = Effect.fn("SpecRepo.setToolLocation")(function* (input: {
        readonly kind: ToolKind;
        readonly ref: string;
        readonly location: string;
      }) {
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

      return SpecRepo.of({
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
        copyIncreases: (from, to) =>
          Effect.gen(function* () {
            const [a, b] = [yield* findVersion(from), yield* findVersion(to)];
            yield* copyIncreases(a.versionId, b.versionId, false);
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
      });
    }),
  ).pipe(Layer.provide(OrderPricing.layer));
}
