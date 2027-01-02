import {
  type BoardOrderKind,
  BoardOrderToPrint,
  BoardPriceBandRow,
  bandPrice,
  businessDate,
  type CollectionStatus,
  CurrentUser,
  convertPrice,
  describePartNo,
  disguisedItemCode,
  GoodsReceipt,
  GoodsReceiptLine,
  GoodsReceiptSummary,
  HOME_CURRENCY,
  InvalidState,
  type IsoDate,
  ItemNo,
  isBeyondOverReceiptTolerance,
  isOverReceived,
  isShortBeyondTolerance,
  itemNumber,
  LB_PER_TON,
  maxReceivableQty,
  type NewPurchaseOrderLine,
  NotFound,
  NotLatestSpecVersion,
  OverReceiptRefused,
  type PagePurchaseOrdersInput,
  type PriceCurrency,
  PrintedAddress,
  type PurchaseDeliverTo,
  PurchaseFollowUp,
  type PurchaseFollowUpReason,
  PurchaseOrder,
  PurchaseOrderBookLine,
  type PurchaseOrderCategory,
  PurchaseOrderCharge,
  type PurchaseOrderChargeInput,
  PurchaseOrderLine,
  type PurchaseOrderLineSort,
  type PurchaseOrderLineStatus,
  PurchaseOrderSend,
  type PurchaseOrderSendMethod,
  type PurchaseOrderStatus,
  PurchaseOrderSummary,
  type PurchaseOrderType,
  PurchasePriceBasis,
  type purchaseOrderSorts,
  RECENTLY_PRINTED_BOARD_ORDERS,
  receiptPallets,
  refusesBeyondOverReceiptTolerance,
  roundPrice,
  SentToOldAddress,
  type SentToOldAddressInput,
  StockPartKind,
  type ToolingLineInput,
  type ToolingReceiptInput,
  type UnknownReference,
  ValidationFailed,
  withoutItemCode,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { drawingStatusSql, lineDrawingSql } from "../attachments/drawingSql.ts";
import { containsPattern, partFound } from "../customers/sqlHelpers.ts";
import { requireOpenDay } from "../finance/periods.ts";
import { postCodeEntry } from "../freight/postCodeSql.ts";
import { billArrived, orderLinesOfPo } from "../invoicing/billArrived.ts";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import {
  closedWholeItemJob,
  returnWholeItem,
  returnWork,
  takeBackWork,
} from "../outwork/returns.ts";
import { tellingLateArrivals } from "../production/lateArrivals.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { BY_CANCELLED_BOL } from "../shared/cancelledShipments.ts";
import { decodeJsonRows } from "../shared/JsonRows.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { keysetPage, type ListPageOf, type SortKey, wordKeys } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { type ReceiveInput, StockLedger } from "../shared/StockLedger.ts";
import { requireWhole } from "../shared/wholePieces.ts";
import {
  attachNeeds,
  type ResolvedToolingLine,
  receiveToolingLine,
  resolveToolingLine,
} from "../tooling/toolingLines.ts";
import { toCollectSql } from "../transport/collectionSql.ts";
import { SHIP_TO_ADDRESS } from "../transport/planningSql.ts";
import { boardLineItemNo } from "./boardLineItem.ts";
import { BOARD_ORDER_IS_JOB, BOARD_ORDER_TO_PRINT } from "./boardOrderKind.ts";
import { BOARD_LINE_RUNS_ON } from "./boardRunsOn.ts";
import { bandsIn, buyingRates } from "./buyingRate.ts";
import { EXPECTED_ON } from "./expectedOn.ts";
import { settleShortFollowUps, syncBilledAhead } from "./followUpSync.ts";
import { palletEstimateSql } from "./palletEstimate.ts";
import { PRICE_BOOK_CODE, priceBookBands } from "./priceBookBands.ts";
import { boardFt2OnOrder, purchaseValueSql } from "./purchaseValues.ts";
import {
  PO_CUSTOMER_ADDRESS,
  PO_OLD_ADDRESS,
  PO_SEND_STATE,
  PO_SHIP_TO_FROM,
} from "./sendState.ts";

type Page = { readonly limit?: number; readonly offset?: number };

export interface ListPurchaseOrdersInput extends Page {
  readonly supplierCode?: string;
  readonly type?: PurchaseOrderType;
  readonly category?: PurchaseOrderCategory;
  readonly status?: PurchaseOrderStatus;
  readonly outstandingOnly?: boolean;
  readonly salesOrderNo?: number;
  readonly orderedFrom?: IsoDate;
  readonly orderedTo?: IsoDate;
}

export interface ListPurchaseOrderLinesInput extends Page {
  readonly supplierCode?: string;
  /** Only lines of suppliers this buyer looks after. */
  readonly buyerCode?: string;
  readonly poNo?: number;
  readonly type?: PurchaseOrderType;
  readonly category?: PurchaseOrderCategory;
  readonly partId?: number;
  readonly worksOrderNo?: number;
  /** Lines bought for this sales order (its line, its job's line, or the PO's order). */
  readonly salesOrderNo?: number;
  readonly status?: PurchaseOrderLineStatus;
  readonly outstandingOnly?: boolean;
  /** Leaves cancelled lines out: nothing was bought on them. */
  readonly notCancelled?: boolean;
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
  /** Expected (the supplier's last date, else due) from/to, inclusive. */
  readonly expectedFrom?: IsoDate;
  readonly expectedTo?: IsoDate;
  readonly orderedFrom?: IsoDate;
  readonly orderedTo?: IsoDate;
  readonly unacknowledgedOnly?: boolean;
  readonly collectionStatuses?: ReadonlyArray<CollectionStatus>;
  /** Default `due`. */
  readonly sortBy?: PurchaseOrderLineSort;
  /** One line (the order book's write RPCs return the line they changed). */
  readonly id?: number;
  /** Every matching line up to `limit` (reports), past the usual page cap of 500. */
  readonly unpaged?: boolean;
  /**
   * Board orders nothing needs any more (PCKs003): open board lines with nothing received,
   * ordered before this date, for no live job or sales order.
   */
  readonly staleBefore?: IsoDate;
  /** The customer the line is for, from and to this code. */
  readonly customerFrom?: string;
  readonly customerTo?: string;
}

export interface ListPurchaseOrdersToPrintInput {
  readonly poNos?: ReadonlyArray<number>;
  readonly type?: PurchaseOrderType;
  readonly supplierCode?: string;
  readonly orderedFrom?: IsoDate;
  readonly orderedTo?: IsoDate;
  readonly unprintedOnly?: boolean;
  readonly boardKind?: BoardOrderKind;
}

/** A line as the server raises it: a subcontract line also names the job step it pays for. */
export interface PurchaseOrderLineToRaise extends NewPurchaseOrderLine {
  /**
   * Board lines for a job: the mill scores the sheets can be ordered with, when the caller
   * knows them (Board to order knows the component); else the item's (`itemMillScores`).
   */
  readonly millScores16ths?: ReadonlyArray<number>;
  readonly jobOperation?: {
    readonly id: number;
    /** How much of the step one unit of the line covers. */
    readonly qtyEach: number;
    /** The line counts sheets, not pieces. */
    readonly inSheets?: boolean;
  };
}

export interface CreatePurchaseOrderInput {
  readonly type: PurchaseOrderType;
  readonly category?: PurchaseOrderCategory;
  readonly supplierCode: string;
  readonly supplierAddressId?: number;
  readonly deliverTo?: PurchaseDeliverTo;
  readonly customerDeliveryAddressId?: number;
  readonly salesOrderNo?: number;
  readonly orderDate?: IsoDate;
  readonly currencyCode?: string;
  readonly exchangeRate?: number;
  readonly notes?: string;
  readonly lines?: ReadonlyArray<PurchaseOrderLineToRaise>;
}

export interface UpdatePurchaseOrderInput {
  readonly opened?: Readonly<Record<string, unknown>>;
  readonly poNo: number;
  /** Another supplier, until it is first sent. */
  readonly supplierCode?: string;
  readonly notes?: string;
  readonly supplierAddressId?: number | null;
  readonly deliverTo?: PurchaseDeliverTo;
  readonly customerDeliveryAddressId?: number | null;
  readonly salesOrderNo?: number | null;
  readonly exchangeRate?: number | null;
}

export interface UpdatePurchaseOrderLineInput {
  readonly opened?: Readonly<Record<string, unknown>>;
  readonly id: number;
  readonly description?: string;
  readonly quantity?: number;
  readonly unitCode?: string;
  readonly price?: number;
  readonly sheetFt2?: number;
  readonly discountPct?: number;
  readonly dueOn?: IsoDate | null;
  readonly worksOrderNo?: number | null;
  readonly expenseDepartment?: string;
  readonly expenseCostCentre?: string;
  readonly expenseNominal?: string;
  readonly packSize?: number | null;
  readonly supplierRef?: string;
  readonly reopen?: boolean;
  readonly tooling?: ToolingLineInput;
  readonly withMillScores?: boolean;
}

export interface ReceiveGoodsInput {
  readonly poNo: number;
  readonly supplierAdviceNo?: string;
  readonly receivedOn?: IsoDate;
  readonly idempotencyKey?: string;
  readonly directToCustomer?: boolean;
  readonly lines: ReadonlyArray<{
    readonly poLineId: number;
    readonly quantity: number;
    readonly markComplete?: boolean;
    readonly acceptOverReceipt?: boolean;
    readonly acceptCompleteLine?: boolean;
    readonly notAsOrdered?: string;
    readonly damagedQty?: number;
    readonly damageNote?: string;
    readonly locationCode?: string;
    readonly pallets?: ReadonlyArray<{
      readonly quantity: number;
      readonly palletTypeCode?: string;
      readonly locationCode?: string;
    }>;
    /** Tooling lines: what the receiver checked (Trello card 114). */
    readonly tooling?: ToolingReceiptInput;
  }>;
}

/** One supplier delivery note over lines of several of its POs. */
export interface ReceiveSupplierDeliveryInput {
  readonly supplierCode: string;
  readonly supplierAdviceNo?: string;
  readonly receivedOn?: IsoDate;
  readonly idempotencyKey?: string;
  readonly lines: ReceiveGoodsInput["lines"];
}

export interface ListGoodsReceiptsInput extends Page {
  readonly poNo?: number;
  readonly supplierCode?: string;
  readonly partId?: number;
  readonly receivedFrom?: IsoDate;
  readonly receivedTo?: IsoDate;
}

export interface ListPurchaseFollowUpsInput extends Page {
  readonly poNo?: number;
  readonly supplierCode?: string;
  readonly openOnly?: boolean;
}

type Errors = NotFound | UnknownReference | InvalidState | ValidationFailed;
/** Adding a line can also stop at an older spec version (stocked-product lines). */
type LineErrors = Errors | NotLatestSpecVersion;

/** Which PO types carry which optional line fields. */
const takesExpenseCoding = (type: string) => type === "sundry" || type === "tooling";
const takesPackDetails = (type: string) => type === "stocked_product" || type === "back_to_back";

/** Raised inside the receipt transaction when another request already used the key. */
class IdempotentReplay extends Data.TaggedError("IdempotentReplay")<{ readonly key: string }> {}

/** How `pagePurchaseOrders` orders each sort; the PO number makes every order unique. */
const poNoKey: SortKey<PurchaseOrderSummary> = {
  sql: "po.po_no",
  type: "int",
  value: (o) => o.poNo,
};
const poSortKeys: Record<
  (typeof purchaseOrderSorts)[number],
  ReadonlyArray<SortKey<PurchaseOrderSummary>>
> = {
  poNo: [poNoKey],
  supplier: [...wordKeys<PurchaseOrderSummary>("s.name", (o) => o.supplierName), poNoKey],
  type: [{ sql: "po.type", type: "text", value: (o) => o.type }, poNoKey],
  orderDate: [{ sql: "po.order_date", type: "date", value: (o) => o.orderDate }, poNoKey],
};

const pageOf = (input: Page) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const defaultCategory: Record<PurchaseOrderType, PurchaseOrderCategory> = {
  board: "raw_material",
  sundry: "sundries",
  stocked_product: "bought_in",
  back_to_back: "bought_in",
  // Dies and plates are charged to sundries, as they were on OrderlineBOX's sundries POs.
  tooling: "sundries",
};

const SupplierRow = Schema.Struct({
  code: Schema.String,
  currencyCode: Schema.String,
  inactive: Schema.Boolean,
});
/** A finished part's spec version and whether it is bought in to receive to stock. */
const BoughtInRow = Schema.Struct({
  boughtIn: Schema.Boolean,
  boughtInType: Schema.NullOr(Schema.String),
  specNo: ItemNo,
  versionNo: Schema.Int,
  latestVersionNo: Schema.Int,
  latestPartId: Schema.NullOr(Schema.Int),
  latestPartNo: Schema.NullOr(Schema.String),
});
const PriceOnFileRow = Schema.Struct({
  price: Schema.Number,
  unitCode: Schema.String,
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
  currencyCode: Schema.String,
});
const NominalRow = Schema.Struct({ defaultNominal: Schema.String });
const PartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  description: Schema.String,
  unitCode: Schema.String,
  sheetFt2: Schema.NullOr(Schema.Number),
  materialId: Schema.NullOr(Schema.Int),
});
/** What a supplier charges for a board grade, and what a sheet of it is priced from. */
const BoardPriceRow = Schema.Struct({
  currencyCode: Schema.String,
  breaksPerOrder: Schema.Boolean,
  priceBookCode: Schema.NullOr(Schema.String),
  bands: Schema.Array(BoardPriceBandRow),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  width16ths: Schema.Int,
  length16ths: Schema.Int,
});
/** Rolls are ordered and stocked in pounds and priced per ton. */
const ROLL_UNIT = "LB";
const SalesOrderLineRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  partId: Schema.Int,
  description: Schema.String,
});
const HeaderLockRow = Schema.Struct({
  poNo: Schema.Int,
  type: Schema.String,
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  deliverTo: Schema.String,
  customerDeliveryAddressId: Schema.NullOr(Schema.Int),
  salesOrderNo: Schema.NullOr(Schema.Int),
  status: Schema.String,
  category: Schema.String,
  printedAt: Schema.NullOr(Schema.String),
});
const LineLockRow = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  poType: Schema.String,
  partId: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  priceBasis: PurchasePriceBasis,
  worksOrderNo: Schema.NullOr(Schema.Int),
  status: Schema.String,
  unitCost: Schema.Number,
  /** One price for the lot, whatever the quantity; null on a line priced any other way. */
  lotValue: Schema.NullOr(Schema.Number),
  /** Sent back for credit, not to come again. */
  creditedQty: Schema.Number,
  /** Home-currency value of one unit of the PO's currency: 1 without a rate. */
  exchangeRate: Schema.Number,
  tolerancePct: Schema.Number,
  unitCode: Schema.String,
  jobOperationId: Schema.NullOr(Schema.Int),
  stepQtyEach: Schema.Number,
  printedAt: Schema.NullOr(Schema.String),
  millScores16ths: Schema.Array(Schema.Int),
  /** The part's kind: board is received as one lot of sheets per receipt. */
  partKind: Schema.NullOr(StockPartKind),
  palletQty: Schema.NullOr(Schema.Int),
});
const IdRow = Schema.Struct({ id: Schema.Int });
const NumberRow = Schema.Struct({ value: Schema.Int });
const GrnKeyRow = Schema.Struct({ grnNo: Schema.Int, poNo: Schema.Int });
const GrnLockRow = Schema.Struct({
  grnNo: Schema.Int,
  poNo: Schema.Int,
  cancelled: Schema.Boolean,
  directToCustomer: Schema.Boolean,
});
const GrnLineRow = Schema.Struct({
  id: Schema.Int,
  poLineId: Schema.Int,
  quantity: Schema.Number,
  damagedQty: Schema.Number,
});
/** A pallet a receipt made: untouched while its receipt is its only movement. */
const GrnPalletRow = Schema.Struct({
  id: Schema.Int,
  quantity: Schema.Number,
  touched: Schema.Boolean,
  issuedTo: Schema.NullOr(Schema.Int),
  despatched: Schema.Boolean,
});
const LinePoRow = Schema.Struct({ id: Schema.Int, poNo: Schema.Int, supplierCode: Schema.String });
const PoLineStateRow = Schema.Struct({
  id: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  receivedQty: Schema.Number,
});

/** What a line's default price depends on the rest of its PO for. */
interface LineOrder {
  readonly currency: PriceCurrency;
  /** Any currency at today's buying rate, to put a price on file in the order's. */
  readonly rates: (currencyCode: string) => PriceCurrency;
  /** The board on the PO, ft², with every line being added. */
  readonly boardFt2: Effect.Effect<number>;
}

/** Unit costs are kept to 8 decimals: a small part's is a fraction of a cent. */
const roundUnitCost = (value: number) => Math.round(value * 1e8) / 1e8;

/**
 * The share of a lot's one price that `received` of it carries: in full once the line is
 * complete, however many came, less what went back for credit.
 */
const lotShare = (
  line: { readonly quantity: number; readonly creditedQty: number },
  received: number,
  complete: boolean,
) => {
  if (received <= 0) return 0;
  const covered = complete ? Math.max(received, line.quantity - line.creditedQty) : received;
  return Math.min(covered / line.quantity, 1);
};

const rowsOf = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.Array(schema));

const decodeSuppliers = rowsOf(SupplierRow);
const decodeBoughtIn = rowsOf(BoughtInRow);
const decodePriceOnFile = rowsOf(PriceOnFileRow);
const decodeNominals = rowsOf(NominalRow);
const decodeParts = rowsOf(PartRow);
const decodeSheetAreas = rowsOf(
  Schema.Struct({ id: Schema.Int, sheetFt2: Schema.NullOr(Schema.Number) }),
);
const decodeBoardPrices = rowsOf(BoardPriceRow);
const decodeSalesOrderLines = rowsOf(SalesOrderLineRow);
const decodeHeaderLocks = rowsOf(HeaderLockRow);
const decodeLineLocks = rowsOf(LineLockRow);
const decodeIds = rowsOf(IdRow);
const decodeSetAside = rowsOf(
  Schema.Struct({
    id: Schema.Int,
    quantity: Schema.Number,
    worksOrderNo: Schema.NullOr(Schema.Int),
    note: Schema.String,
  }),
);
const decodeMillScores = rowsOf(Schema.Struct({ scores: Schema.Array(Schema.Int) }));
const decodeNumbers = rowsOf(NumberRow);
const decodeBoardOrdersToPrint = rowsOf(BoardOrderToPrint);
const decodeGrnKeys = rowsOf(GrnKeyRow);
const decodeGrnLocks = rowsOf(GrnLockRow);
const decodeGrnLines = rowsOf(GrnLineRow);
const decodeGrnPallets = rowsOf(GrnPalletRow);
const decodePoLineStates = rowsOf(PoLineStateRow);
const decodeLinePos = rowsOf(LinePoRow);
const decodePoRates = rowsOf(
  Schema.Struct({ currencyCode: Schema.String, exchangeRate: Schema.NullOr(Schema.Number) }),
);
const decodeRates = rowsOf(Schema.Struct({ rate: Schema.Number }));
const decodeGrades = rowsOf(Schema.Struct({ value: Schema.String, supplied: Schema.Boolean }));
/**
 * A PO line's `tooling` column is JSON, so the approval date of the drawing in it is text, while
 * the row's own dates are dates.
 */
const jsonTooling = { tooling: Schema.toCodecJson(PurchaseOrderLine.fields.tooling) };
const decodeLineRows = rowsOf(Schema.Struct({ ...PurchaseOrderLine.fields, ...jsonTooling }));
const decodeLines = (rows: unknown) =>
  Effect.map(decodeLineRows(rows), (lines) => lines.map((l) => new PurchaseOrderLine(l)));
const decodeLineItems = rowsOf(
  Schema.Struct({ id: Schema.Int, itemNo: Schema.NullOr(Schema.String) }),
);
const decodeBookLineRows = rowsOf(
  Schema.Struct({ ...PurchaseOrderBookLine.fields, ...jsonTooling }),
);
const decodeBookLines = (rows: unknown) =>
  Effect.map(decodeBookLineRows(rows), (lines) => lines.map((l) => new PurchaseOrderBookLine(l)));
const decodeSummaries = rowsOf(PurchaseOrderSummary);
const decodeSentToOldAddress = rowsOf(SentToOldAddress);
const decodeReceiptSummaries = rowsOf(GoodsReceiptSummary);
const decodeJsonLines = decodeJsonRows(PurchaseOrderLine);
const decodeJsonReceiptSummaries = decodeJsonRows(GoodsReceiptSummary);
const decodeReceiptLines = rowsOf(GoodsReceiptLine);
const decodeFollowUps = rowsOf(PurchaseFollowUp);
const decodeJsonFollowUps = decodeJsonRows(PurchaseFollowUp);
const decodeJsonCharges = decodeJsonRows(PurchaseOrderCharge);
const decodeJsonSends = decodeJsonRows(PurchaseOrderSend);
const decodeJsonAddress = Schema.decodeUnknownEffect(
  Schema.toCodecJson(Schema.NullOr(PrintedAddress)),
);
const decodeAddressOwners = rowsOf(Schema.Struct({ customerCode: Schema.String }));

const sum = (values: ReadonlyArray<number>) => values.reduce((a, b) => a + b, 0);
/** A quantity to 2 decimals, as stored. */
const qty = (value: number) => Math.round(value * 100) / 100;

/**
 * Purchase orders, their lines and goods receipts. Line values are computed in SQL from
 * the price basis: per MSF of sheet area for board, per ton of 2,000 lb for chipboard rolls
 * (whose quantity is pounds), per unit per-value otherwise (a unit with per-value 0, e.g.
 * LOT, prices the whole line).
 */
export class PurchasingRepo extends Context.Service<
  PurchasingRepo,
  {
    readonly listPurchaseOrders: (
      input: ListPurchaseOrdersInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseOrderSummary>>;
    /** Open POs whose supplier was sent a delivery address that has changed since. */
    readonly sentToOldAddress: (
      input: SentToOldAddressInput,
    ) => Effect.Effect<ReadonlyArray<SentToOldAddress>>;
    readonly pagePurchaseOrders: (
      input: PagePurchaseOrdersInput,
    ) => Effect.Effect<ListPageOf<PurchaseOrderSummary>>;
    readonly listPurchaseOrderLines: (
      input: ListPurchaseOrderLinesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseOrderBookLine>>;
    /** One order-book line, by id. */
    readonly getBookLine: (id: number) => Effect.Effect<PurchaseOrderBookLine, NotFound>;
    readonly setLineAcknowledged: (input: {
      readonly id: number;
      readonly acknowledged: boolean;
    }) => Effect.Effect<PurchaseOrderBookLine, NotFound, CurrentUser>;
    readonly setLineExpectedValue: (input: {
      readonly id: number;
      readonly expectedValue: number | null;
    }) => Effect.Effect<PurchaseOrderBookLine, NotFound>;
    readonly getPurchaseOrder: (poNo: number) => Effect.Effect<PurchaseOrder, NotFound>;
    readonly createPurchaseOrder: (
      input: CreatePurchaseOrderInput,
    ) => Effect.Effect<PurchaseOrder, LineErrors, CurrentUser>;
    readonly updatePurchaseOrder: (
      input: UpdatePurchaseOrderInput,
    ) => Effect.Effect<PurchaseOrder, NotFound | InvalidState | ValidationFailed>;
    /** Every charge the PO is to have, in place of what it has. */
    readonly setPurchaseOrderCharges: (
      poNo: number,
      charges: ReadonlyArray<PurchaseOrderChargeInput>,
      opened?: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<PurchaseOrder, NotFound | InvalidState | UnknownReference, CurrentUser>;
    readonly addPurchaseOrderLine: (
      poNo: number,
      line: PurchaseOrderLineToRaise,
    ) => Effect.Effect<PurchaseOrderLine, LineErrors, CurrentUser>;
    readonly updatePurchaseOrderLine: (
      input: UpdatePurchaseOrderLineInput,
    ) => Effect.Effect<PurchaseOrderLine, Errors, CurrentUser>;
    readonly completePurchaseOrderLine: (
      id: number,
      /** Ask the supplier for what is missing when it closes well short. Default true. */
      askForRest?: boolean,
    ) => Effect.Effect<PurchaseOrderLine, NotFound | InvalidState, CurrentUser>;
    readonly cancelPurchaseOrderLine: (
      id: number,
    ) => Effect.Effect<PurchaseOrderLine, NotFound | InvalidState, CurrentUser>;
    /** Cancels every line of a PO; with goods in, `goods` says what becomes of them. */
    readonly cancelPurchaseOrder: (
      poNo: number,
      goods?: "keep" | "cancel_receipts",
    ) => Effect.Effect<PurchaseOrder, NotFound | InvalidState, CurrentUser>;
    /** The supplier's own number for the order: on no document, and it locks nothing. */
    readonly setSupplierOrderNo: (input: {
      readonly poNo: number;
      readonly supplierOrderNo: string;
    }) => Effect.Effect<PurchaseOrder, NotFound>;
    /** Logs that the PO went to the supplier. */
    readonly listToPrint: (
      input: ListPurchaseOrdersToPrintInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseOrder>>;
    /** "Print board orders": one tab's board POs to print, or its recently printed ones. */
    readonly listBoardOrdersToPrint: (input: {
      readonly kind: BoardOrderKind;
      readonly printed?: boolean;
    }) => Effect.Effect<ReadonlyArray<BoardOrderToPrint>, never, CurrentUser>;
    readonly markPrinted: (
      poNos: ReadonlyArray<number>,
    ) => Effect.Effect<number, NotFound, CurrentUser>;
    readonly unlock: (
      poNo: number,
    ) => Effect.Effect<PurchaseOrder, NotFound | InvalidState, CurrentUser>;
    readonly cancelLines: (
      ids: ReadonlyArray<number>,
    ) => Effect.Effect<number, NotFound | InvalidState, CurrentUser>;
    /**
     * Calls a job step off against an open outwork PO of the supplier (its blanket PO): the
     * line is added whether or not the order is printed, since the blanket is there for it.
     */
    readonly addCallOffLine: (input: {
      readonly poNo: number;
      readonly supplierCode: string;
      readonly line: PurchaseOrderLineToRaise;
    }) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
    readonly recordSent: (input: {
      readonly poNo: number;
      readonly method: PurchaseOrderSendMethod;
      readonly sentTo?: string;
      readonly note?: string;
      /** The files that went with it; without this, every file but old revisions. */
      readonly attachmentIds?: ReadonlyArray<number>;
    }) => Effect.Effect<PurchaseOrder, NotFound | InvalidState, CurrentUser>;
    /** Cancels a goods receipt whose stock is untouched, undoing what it did. */
    readonly cancelGoodsReceipt: (input: {
      readonly grnNo: number;
      readonly reason?: string;
    }) => Effect.Effect<GoodsReceipt, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly receiveGoods: (
      input: ReceiveGoodsInput,
    ) => Effect.Effect<GoodsReceipt, Errors | OverReceiptRefused, CurrentUser>;
    /** One delivery note over several POs of a supplier: a GRN per PO, all or none. */
    readonly receiveSupplierDelivery: (
      input: ReceiveSupplierDeliveryInput,
    ) => Effect.Effect<ReadonlyArray<GoodsReceipt>, Errors | OverReceiptRefused, CurrentUser>;
    readonly listGoodsReceipts: (
      input: ListGoodsReceiptsInput,
    ) => Effect.Effect<ReadonlyArray<GoodsReceiptSummary>>;
    readonly getGoodsReceipt: (grnNo: number) => Effect.Effect<GoodsReceipt, NotFound>;
    readonly listPurchaseFollowUps: (
      input: ListPurchaseFollowUpsInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseFollowUp>>;
    readonly clearPurchaseFollowUp: (input: {
      readonly id: number;
      readonly note?: string;
    }) => Effect.Effect<PurchaseFollowUp, NotFound | InvalidState, CurrentUser>;
    readonly acceptReceivedBoard: (input: {
      readonly grnLineId: number;
      readonly note?: string;
    }) => Effect.Effect<
      { readonly sheets: number; readonly worksOrderNo: number | null },
      NotFound | InvalidState,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/PurchasingRepo") {
  static readonly layer = Layer.effect(
    PurchasingRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const sequences = yield* Sequences;
      const ledger = yield* StockLedger;
      const quotingSetup = yield* QuotingSetupRepo;
      const invoices = yield* InvoiceStore;

      // Expressions over `purchase_order_lines l`.
      const perValue = sql`unit_per(l.unit_code)`;
      const unitCost = sql`round(
        (CASE WHEN l.price_basis = 'per_msf' THEN l.sheet_ft2 / 1000 * l.price
              WHEN l.price_basis = 'per_ton' THEN l.price / ${LB_PER_TON}::numeric
              WHEN ${perValue} = 0 THEN l.price / l.quantity
              ELSE l.price / ${perValue} END) * (1 - l.discount_pct / 100), 8)`;
      const { lineValue, isLot, creditedQty, receivedValue, receiptWorth } = purchaseValueSql(sql);
      const outstanding = sql`(CASE WHEN l.status IN ('open', 'part_received')
                                    THEN greatest(l.quantity - l.received_qty, 0) ELSE 0 END)`;

      /**
       * A board line's linerboard combination, for `purchase_order_lines l` and its part `pt`:
       * the item's own when the line is for a job whose item buys this grade, else the grade's.
       */
      const boardCombinationOfLine = sql`(CASE WHEN pt.kind = 'board' THEN coalesce(
        (SELECT v.board_combination
         FROM works_orders bw
         JOIN parts fp ON fp.id = bw.part_id
         JOIN LATERAL job_design(fp.spec_version_id, bw.kept_design) v ON true
         WHERE bw.wo_no = l.works_order_no
           AND pt.material_id = coalesce(
             (SELECT sm.material_id FROM supplier_materials sm WHERE sm.id = v.supplier_material_id),
             (SELECT sbp.material_id FROM parts sbp WHERE sbp.id = v.stock_board_part_id))),
        (SELECT bm.board_combination FROM materials bm WHERE bm.id = pt.material_id)) END)`;

      /** A tooling line's die or plates (`PurchaseOrderLineTooling`); null on other lines. */
      const toolingOfLine = sql`(CASE WHEN l.tooling_kind IS NOT NULL THEN json_build_object(
        'kind', l.tooling_kind, 'toolingId', l.tooling_id, 'repair', l.tooling_repair,
        'number', coalesce((SELECT tt.number FROM tooling tt WHERE tt.id = l.tooling_id),
                           l.tooling_number),
        'dieType', l.tooling_die_type,
        'dieTypeName', (SELECT dt.name FROM die_types dt WHERE dt.code = l.tooling_die_type),
        'colours', to_json(l.tooling_colours),
        'specNos', coalesce((SELECT json_agg(ts.item_no ORDER BY ts.item_no) FROM specs ts
                             WHERE ts.id = ANY (l.tooling_spec_ids)), '[]'::json),
        'needIds', coalesce((SELECT json_agg(tn.id ORDER BY tn.id) FROM tooling_needs tn
                             WHERE tn.po_line_id = l.id), '[]'::json),
        'charge', (SELECT sum(tn.charge)::float8 FROM tooling_needs tn
                   WHERE tn.po_line_id = l.id),
        'numberUp', l.tooling_number_up, 'width16ths', l.tooling_width_16ths,
        'length16ths', l.tooling_length_16ths, 'sheetWidth16ths', l.tooling_sheet_width_16ths,
        'sheetLength16ths', l.tooling_sheet_length_16ths, 'board', l.tooling_board,
        'drawing', ${sql.literal(lineDrawingSql("l"))},
        'toolLocation', (SELECT tt.location FROM tooling tt WHERE tt.id = l.tooling_id),
        'matches', l.tooling_matches, 'checkNote', l.tooling_check_note) END)`;

      /** How many of line `l`'s item go on a pallet; null when it buys no item that says. */
      const palletQty = sql`(
        SELECT nullif(lv.pallet_qty, 0) FROM parts lp
        JOIN spec_versions lv ON lv.id = lp.spec_version_id WHERE lp.id = l.part_id)`;

      const lineColumns = sql`
        l.id, l.po_no AS "poNo", l.line_no AS "lineNo", l.part_id AS "partId",
        pt.part_no AS "partNo", l.description, l.quantity::float8 AS quantity,
        l.unit_code AS "unitCode", l.in_sheets AS "inSheets",
        l.price::float8 AS price, l.price_basis AS "priceBasis",
        l.sheet_ft2::float8 AS "sheetFt2", pt.roll_width_in::float8 AS "rollWidthIn",
        pt.lb_per_msf::float8 AS "lbPerMsf", l.discount_pct::float8 AS "discountPct",
        l.due_on::text AS "dueOn", ${sql.literal(EXPECTED_ON("l"))}::text AS "expectedOn",
        l.works_order_no AS "worksOrderNo",
        l.sales_order_line_id AS "salesOrderLineId", l.job_operation_id AS "jobOperationId",
        (SELECT jo.seq FROM job_operations jo WHERE jo.id = l.job_operation_id)
          AS "jobOperationSeq",
        coalesce((SELECT sum(os.quantity) FROM outwork_sends os WHERE os.po_line_id = l.id), 0)::float8
          AS "sentQty",
        l.received_qty::float8 AS "receivedQty",
        (CASE WHEN l.status IN ('open', 'part_received')
              THEN greatest(l.quantity - l.received_qty, 0) ELSE 0 END)::float8 AS "outstandingQty",
        l.status, l.completed_at AS "completedAt", ${lineValue}::float8 AS value,
        round(l.price * xr.exchange_rate, 4)::float8 AS "localPrice",
        round(${lineValue} * xr.exchange_rate, 2)::float8 AS "localValue",
        l.expense_department AS "expenseDepartment", l.expense_cost_centre AS "expenseCostCentre",
        l.expense_nominal AS "expenseNominal", l.pack_size::float8 AS "packSize",
        l.supplier_ref AS "supplierRef", ${palletQty} AS "palletQty", ${boardCombinationOfLine} AS "boardCombination",
        l.mill_scores_16ths AS "millScores16ths", l.with_mill_scores AS "withMillScores",
        ${toolingOfLine} AS tooling,
        ${sql.literal(boardLineItemNo("xr"))} AS "itemNo", l.sent_item_code AS "sentItemCode"
      `;
      // `xr` is the line's PO, for its exchange rate.
      const lineFrom = sql`
        FROM purchase_order_lines l
        JOIN purchase_orders xr ON xr.po_no = l.po_no
        LEFT JOIN parts pt ON pt.id = l.part_id
      `;

      const summarySelect = sql`
        SELECT po.po_no AS "poNo", po.type, po.category, po.supplier_code AS "supplierCode",
               s.name AS "supplierName", po.supplier_address_id AS "supplierAddressId",
               po.deliver_to AS "deliverTo",
               po.customer_delivery_address_id AS "customerDeliveryAddressId",
               po.sales_order_no AS "salesOrderNo", po.supplier_order_no AS "supplierOrderNo",
               po.supplier_request_no AS "supplierRequestNo", po.order_date::text AS "orderDate",
               po.currency_code AS "currencyCode",
               po.exchange_rate::float8 AS "exchangeRate", po.notes, po.status,
               po.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = po.created_by) AS "createdByName",
               po.updated_at AS "updatedAt",
               (t.total_value + (SELECT coalesce(sum(oc.value), 0) FROM purchase_order_charges oc
                                 WHERE oc.po_no = po.po_no))::float8 AS "totalValue",
               t.line_count AS "lineCount", t.no_price_lines AS "noPriceLines", t.outstanding,
               (SELECT count(*)::int FROM purchase_follow_ups f
                JOIN purchase_order_lines fl ON fl.id = f.po_line_id
                WHERE fl.po_no = po.po_no AND f.cleared_at IS NULL) AS "openFollowUps",
               s.board_tolerance_pct::float8 AS "receiptTolerancePct",
               po.printed_at AS "printedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = po.printed_by) AS "printedByName",
               po.unlocked_at AS "unlockedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = po.unlocked_by) AS "unlockedByName",
               ${sql.literal(PO_SEND_STATE)} AS "sendState",
               (SELECT max(ps.sent_at) FROM purchase_order_sends ps WHERE ps.po_no = po.po_no)
                 AS "lastSentAt"
        FROM purchase_orders po
        JOIN suppliers s ON s.code = po.supplier_code
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(${lineValue}) FILTER (WHERE l.status <> 'cancelled'), 0) AS total_value,
                 count(*)::int AS line_count,
                 (count(*) FILTER (WHERE l.status <> 'cancelled' AND l.price = 0))::int
                   AS no_price_lines,
                 coalesce(bool_or(l.status IN ('open', 'part_received')), false) AS outstanding
          FROM purchase_order_lines l
          WHERE l.po_no = po.po_no
        ) t
      `;

      const receiptSelect = sql`
        SELECT g.grn_no AS "grnNo", g.po_no AS "poNo", po.supplier_code AS "supplierCode",
               (SELECT sn.name FROM suppliers sn WHERE sn.code = po.supplier_code) AS "supplierName",
               g.supplier_advice_no AS "supplierAdviceNo", g.received_on::text AS "receivedOn",
               g.created_at AS "createdAt",
               (SELECT count(*)::int FROM goods_receipt_lines gl WHERE gl.grn_no = g.grn_no)
                 AS "lineCount",
               (SELECT coalesce(sum(gl.quantity), 0)::float8 FROM goods_receipt_lines gl
                 WHERE gl.grn_no = g.grn_no) AS "totalQuantity",
               g.direct_to_customer AS "directToCustomer",
               g.cancelled_at AS "cancelledAt",
               (SELECT u.name FROM auth_user u WHERE u.id = g.cancelled_by) AS "cancelledByName",
               g.cancel_reason AS "cancelReason"
        FROM goods_receipts g JOIN purchase_orders po ON po.po_no = g.po_no
      `;

      const followUpSelect = sql`
        SELECT f.id, l.po_no AS "poNo", f.po_line_id AS "poLineId", l.line_no AS "lineNo",
               po.supplier_code AS "supplierCode", s.name AS "supplierName",
               pt.part_no AS "partNo", l.description, l.unit_code AS "unitCode",
               l.price_basis AS "priceBasis", gl.grn_no AS "grnNo",
               f.grn_line_id AS "grnLineId",
               (CASE WHEN f.reason = 'wrong_goods' THEN coalesce((
                  SELECT sum(ap.quantity) FROM pallets ap
                  WHERE ap.source_grn_line_id = f.grn_line_id
                    AND ap.not_as_ordered IS NOT NULL), 0) ELSE 0 END)::float8
                 AS "setAsideSheets", f.reason,
               (CASE WHEN f.reason = 'short' THEN 'ask_to_send_rest'
                     ELSE 'ask_for_credit' END) AS action,
               f.quantity::float8 AS quantity,
               (CASE WHEN f.reason = 'billed_not_received' THEN (
                  SELECT round(sum(ail.value) * f.quantity / sum(ail.quantity), 2)
                  FROM purchase_invoice_lines ail WHERE ail.po_line_id = f.po_line_id)
                -- Part of a return may have been credited already: the rest's share.
                ELSE (SELECT round(sum(b.value) * least(f.quantity / sum(b.quantity), 1), 2)
                      FROM supplier_return_billing b
                      WHERE b.return_id = f.supplier_return_id) END)::float8 AS "creditValue",
               f.note, f.raised_at AS "raisedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = f.raised_by) AS "raisedBy",
               f.cleared_at AS "clearedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = f.cleared_by) AS "clearedBy",
               f.clear_note AS "clearNote"
        FROM purchase_follow_ups f
        JOIN purchase_order_lines l ON l.id = f.po_line_id
        JOIN purchase_orders po ON po.po_no = l.po_no
        JOIN suppliers s ON s.code = po.supplier_code
        LEFT JOIN parts pt ON pt.id = l.part_id
        LEFT JOIN goods_receipt_lines gl ON gl.id = f.grn_line_id
      `;
      // Open follow-ups first, then by when they were raised.
      const followUpOrder = sql`ORDER BY (f.cleared_at IS NULL) DESC, f.raised_at DESC, f.id DESC`;

      const raiseFollowUp = Effect.fn("PurchasingRepo.raiseFollowUp")(function* (input: {
        readonly poLineId: number;
        readonly grnLineId: number | null;
        readonly reason: PurchaseFollowUpReason;
        readonly quantity: number;
        readonly note?: string;
      }) {
        const quantity = Math.round(input.quantity * 100) / 100;
        if (!(quantity > 0)) return;
        // A line already flagged short and not yet cleared keeps the one flag.
        yield* sql`
          INSERT INTO purchase_follow_ups (po_line_id, grn_line_id, reason, quantity, note,
                                           raised_by)
          VALUES (${input.poLineId}, ${input.grnLineId}, ${input.reason},
                  ${quantity}, ${input.note ?? ""},
                  ${yield* actorId})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
      });

      /** Closing a line more than the tolerance short flags it to ask for the rest. */
      const flagIfShort = (line: {
        readonly id: number;
        readonly quantity: number;
        readonly receivedQty: number;
        readonly tolerancePct: number;
        readonly grnLineId: number | null;
      }) =>
        isShortBeyondTolerance(line.quantity, line.receivedQty, line.tolerancePct)
          ? raiseFollowUp({
              poLineId: line.id,
              grnLineId: line.grnLineId,
              reason: "short",
              quantity: line.quantity - line.receivedQty,
              note: `Closed with ${qty(line.receivedQty)} of ${line.quantity} received`,
            })
          : Effect.void;

      /**
       * How much of PO line `id` the customer has had straight from the supplier: what the BOLs of
       * the order line it was bought for say was drop-shipped. Nothing on a PO that delivers to us.
       */
      const deliveredDirect = (id: number) =>
        sql`
          SELECT coalesce(sum(dl.quantity), 0)::float8 AS quantity
          FROM purchase_order_lines l
          JOIN purchase_orders po ON po.po_no = l.po_no AND po.deliver_to = 'customer'
          LEFT JOIN works_orders w ON w.wo_no = l.works_order_no
          JOIN despatch_lines dl ON dl.drop_ship
            AND dl.sales_order_line_id = coalesce(
              l.sales_order_line_id, job_line_id(w.sales_order_line_id, w.split_from_wo_no))
          JOIN despatch_notes d ON d.despatch_no = dl.despatch_no AND d.status <> 'cancelled'
          WHERE l.id = ${id}
        `.pipe(
          Effect.flatMap(rowsOf(Schema.Struct({ quantity: Schema.Number }))),
          Effect.orDie,
          Effect.map(([row]) => row?.quantity ?? 0),
        );

      const findLine = (id: number) =>
        sql`SELECT ${lineColumns} ${lineFrom} WHERE l.id = ${id}`.pipe(
          Effect.flatMap(decodeLines),
          Effect.orDie,
          Effect.flatMap(([line]) =>
            line
              ? Effect.succeed(line)
              : Effect.fail(new NotFound({ entity: "PurchaseOrderLine", key: String(id) })),
          ),
        );

      /**
       * Keeps the item code each line of POs `poNos` goes to the supplier with (Trello card
       * 120), as they are printed or marked sent: lines that have none kept yet take their
       * item's, or "" for none. It stays so after the item is renumbered, to match the load tag.
       */
      const keepSentItemCodes = Effect.fn("PurchasingRepo.keepSentItemCodes")(function* (
        poNos: ReadonlyArray<number>,
      ) {
        if (poNos.length === 0) return;
        const rows = yield* sql`
          SELECT l.id, ${sql.literal(boardLineItemNo("xr"))} AS "itemNo" ${lineFrom}
          WHERE l.po_no IN ${sql.in(poNos)} AND l.sent_item_code IS NULL
        `.pipe(Effect.flatMap(decodeLineItems), Effect.orDie);
        const byCode = new Map<string, Array<number>>();
        for (const row of rows) {
          const code = (row.itemNo === null ? null : disguisedItemCode(row.itemNo)) ?? "";
          byCode.set(code, [...(byCode.get(code) ?? []), row.id]);
        }
        for (const [code, ids] of byCode) {
          yield* sql`
            UPDATE purchase_order_lines SET sent_item_code = ${code} WHERE id IN ${sql.in(ids)}
          `.pipe(Effect.orDie);
        }
      });

      /** The order with its lines and goods receipts, in one statement. */
      /** The purchase orders `where` picks (on `po`), whole, in order of PO number. */
      const purchaseOrdersWhere = Effect.fn("PurchasingRepo.purchaseOrdersWhere")(function* (
        where: Statement.Fragment,
      ) {
        const rows = yield* sql`
          SELECT h.*,
                 coalesce((SELECT json_agg(x ORDER BY x."lineNo") FROM (
                   SELECT ${lineColumns}, ${sql.literal(BOARD_LINE_RUNS_ON)}::text AS "runsOn"
                   ${lineFrom} WHERE l.po_no = h."poNo"
                 ) x), '[]'::json) AS lines,
                 coalesce((SELECT json_agg(x ORDER BY x."grnNo") FROM (
                   ${receiptSelect} WHERE g.po_no = h."poNo"
                 ) x), '[]'::json) AS receipts,
                 coalesce((SELECT json_agg(x) FROM (
                   ${followUpSelect} WHERE l.po_no = h."poNo" ${followUpOrder}
                 ) x), '[]'::json) AS "followUps",
                 coalesce((SELECT json_agg(x ORDER BY x.id) FROM (
                   SELECT ps.id, ps.method, ps.sent_to AS "sentTo", ps.note,
                          ps.sent_at AS "sentAt",
                          (SELECT u.name FROM auth_user u WHERE u.id = ps.sent_by) AS "sentByName",
                          ps.files
                   FROM purchase_order_sends ps WHERE ps.po_no = h."poNo"
                 ) x), '[]'::json) AS sends,
                 coalesce((SELECT json_agg(x ORDER BY x.id) FROM (
                   SELECT oc.id, oc.charge_type AS "chargeType", oc.description,
                          oc.value::float8 AS value, oc.nominal, bi.id AS "invoiceId",
                          bi.invoice_no AS "invoiceNo"
                   FROM purchase_order_charges oc
                   LEFT JOIN purchase_invoice_lines bl ON bl.po_charge_id = oc.id
                   LEFT JOIN purchase_invoices bi ON bi.id = bl.invoice_id
                   WHERE oc.po_no = h."poNo"
                 ) x), '[]'::json) AS charges,
                 (SELECT (SELECT ${sql.literal(SHIP_TO_ADDRESS)} ${sql.literal(PO_SHIP_TO_FROM)})
                  FROM purchase_orders po WHERE po.po_no = h."poNo") AS "customerDeliveryAddress",
                 CASE WHEN h."sendState" = 'changed' THEN (
                   SELECT ${sql.literal(PO_OLD_ADDRESS)} || '{"phone": ""}'
                   FROM purchase_orders po WHERE po.po_no = h."poNo") END AS "supplierHasAddress",
                 CASE WHEN h."deliverTo" = 'customer' THEN coalesce(
                   (SELECT string_agg(DISTINCT coalesce(nullif(sol.customer_po, ''),
                                                        o.customer_po), ', ')
                    FROM purchase_order_lines pol
                    JOIN sales_order_lines sol ON sol.id = pol.sales_order_line_id
                    JOIN sales_orders o ON o.order_no = sol.order_no
                    WHERE pol.po_no = h."poNo" AND pol.status <> 'cancelled'
                      AND coalesce(nullif(sol.customer_po, ''), o.customer_po) <> ''),
                   (SELECT so.customer_po FROM sales_orders so
                    WHERE so.order_no = h."salesOrderNo"),
                   '') ELSE '' END AS "customerPo"
          FROM (${summarySelect} WHERE ${where}) h
          ORDER BY h."poNo"
        `.pipe(Effect.orDie);
        const summaries = yield* decodeSummaries(rows).pipe(Effect.orDie);
        return yield* Effect.forEach(rows, (row, i) =>
          Effect.gen(function* () {
            const lines = yield* decodeJsonLines(row.lines);
            const receipts = yield* decodeJsonReceiptSummaries(row.receipts);
            const followUps = yield* decodeJsonFollowUps(row.followUps);
            const sends = yield* decodeJsonSends(row.sends);
            const charges = yield* decodeJsonCharges(row.charges);
            const customerDeliveryAddress = yield* decodeJsonAddress(
              row.customerDeliveryAddress,
            ).pipe(Effect.orDie);
            const supplierHasAddress = yield* decodeJsonAddress(row.supplierHasAddress).pipe(
              Effect.orDie,
            );
            const {
              lineCount: _lineCount,
              outstanding: _outstanding,
              lastSentAt: _lastSentAt,
              ...header
            } = summaries[i]!;
            return new PurchaseOrder({
              ...header,
              customerDeliveryAddress,
              supplierHasAddress,
              customerPo: String(row.customerPo ?? ""),
              charges,
              lines,
              receipts,
              followUps,
              sends,
            });
          }),
        );
      });

      const getPurchaseOrder = Effect.fn("PurchasingRepo.getPurchaseOrder")(function* (
        poNo: number,
      ) {
        const [order] = yield* purchaseOrdersWhere(sql`po.po_no = ${poNo}`);
        if (!order) return yield* new NotFound({ entity: "PurchaseOrder", key: String(poNo) });
        return order;
      });

      const listPurchaseOrders = Effect.fn("PurchasingRepo.listPurchaseOrders")(function* (
        input: ListPurchaseOrdersInput,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.type ? [sql`po.type = ${input.type}`] : []),
          ...(input.category ? [sql`po.category = ${input.category}`] : []),
          ...(input.status ? [sql`po.status = ${input.status}`] : []),
          ...(input.outstandingOnly ? [sql`t.outstanding`] : []),
          ...(input.salesOrderNo !== undefined
            ? [sql`po.sales_order_no = ${input.salesOrderNo}`]
            : []),
          ...(input.orderedFrom ? [sql`po.order_date >= ${input.orderedFrom}::date`] : []),
          ...(input.orderedTo ? [sql`po.order_date <= ${input.orderedTo}::date`] : []),
        ];
        return yield* sql`
          ${summarySelect} WHERE ${sql.and(where)}
          ORDER BY po.order_date DESC, po.po_no DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      const sentToOldAddress = Effect.fn("PurchasingRepo.sentToOldAddress")(function* (
        input: SentToOldAddressInput,
      ) {
        const where = [
          ...(input.orderNos === undefined
            ? []
            : [
                sql`(${sql.in("po.sales_order_no", input.orderNos)} OR EXISTS (
                  SELECT 1 FROM purchase_order_lines pl
                  JOIN sales_order_lines sl ON sl.id = pl.sales_order_line_id
                  WHERE pl.po_no = po.po_no AND pl.status <> 'cancelled'
                    AND ${sql.in("sl.order_no", input.orderNos)}))`,
              ]),
          ...(input.deliveryAddressId === undefined
            ? []
            : [sql`${input.deliveryAddressId} = (SELECT da.id ${sql.literal(PO_SHIP_TO_FROM)})`]),
          ...(input.customerCode === undefined
            ? []
            : [sql`${input.customerCode} = (SELECT c.code ${sql.literal(PO_SHIP_TO_FROM)})`]),
        ];
        // Only what is still to come can go to the wrong place. One that no longer goes to a
        // customer at all was changed on the PO itself, which says so.
        return yield* sql`
          SELECT po.po_no AS "poNo", s.name AS "supplierName",
                 (SELECT max(ps.sent_at) FROM purchase_order_sends ps WHERE ps.po_no = po.po_no)
                   AS "sentAt"
          FROM purchase_orders po JOIN suppliers s ON s.code = po.supplier_code
          WHERE po.status = 'open' AND po.deliver_to = 'customer' AND ${sql.and(where)}
            AND ${sql.literal(PO_OLD_ADDRESS)} IS NOT NULL
          ORDER BY po.po_no
        `.pipe(Effect.flatMap(decodeSentToOldAddress), Effect.orDie);
      });

      const pagePurchaseOrders = Effect.fn("PurchasingRepo.pagePurchaseOrders")(function* (
        input: PagePurchaseOrdersInput,
      ) {
        // Open with goods in: some line received or completed.
        const partReceived = sql`EXISTS (
          SELECT 1 FROM purchase_order_lines r
          WHERE r.po_no = po.po_no AND (r.received_qty > 0 OR r.status = 'complete')
        )`;
        const statuses = input.statuses ?? [];
        const statusConditions = [
          ...(statuses.includes("open") ? [sql`(po.status = 'open' AND NOT ${partReceived})`] : []),
          ...(statuses.includes("part_received")
            ? [sql`(po.status = 'open' AND ${partReceived})`]
            : []),
          ...(statuses.includes("complete") ? [sql`po.status = 'complete'`] : []),
          ...(statuses.includes("cancelled") ? [sql`po.status = 'cancelled'`] : []),
        ];
        // A PO number with a load tag's item code after it is the PO number (Trello card 120).
        const search =
          input.search === undefined ? undefined : withoutItemCode(input.search.trim());
        const sort = input.sort ?? { by: "poNo", desc: true };
        const paging = keysetPage(sql, poSortKeys[sort.by], {
          after: input.after,
          limit: input.limit,
          flip: sort.desc,
        });
        const where = [
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.types?.length ? [sql`po.type IN ${sql.in(input.types)}`] : []),
          ...(statusConditions.length > 0 ? [sql.or(statusConditions)] : []),
          ...(input.sendStates?.length
            ? [sql`${sql.literal(PO_SEND_STATE)} IN ${sql.in(input.sendStates)}`]
            : []),
          ...(input.outstandingOnly ? [sql`t.outstanding`] : []),
          ...(search
            ? [
                // The supplier match on suppliers alone, once, not on every joined order row.
                sql`(po.po_no::text ILIKE ${containsPattern(search)}
                     OR po.supplier_code IN (
                       SELECT ms.code FROM suppliers ms
                       WHERE ms.code ILIKE ${containsPattern(search)}
                          OR ms.name ILIKE ${containsPattern(search)})
                     OR po.supplier_order_no ILIKE ${containsPattern(search)}
                     OR po.sales_order_no::text = ${search}
                     -- What it buys: a job, a grade, a size or a description.
                     OR po.po_no IN (
                       SELECT sl.po_no FROM purchase_order_lines sl
                       LEFT JOIN parts p ON p.id = sl.part_id
                       LEFT JOIN materials sm ON sm.id = p.material_id
                       WHERE sl.works_order_no::text = ${search}
                          OR sl.supplier_ref ILIKE ${containsPattern(search)}
                          OR ${partFound(sql, search, ["sl.description", "sm.grade"])})
                     -- The delivery note it came in with.
                     OR po.po_no IN (
                       SELECT sg.po_no FROM goods_receipts sg
                       WHERE sg.supplier_advice_no ILIKE ${containsPattern(search)}))`,
              ]
            : []),
          ...(paging.where ? [paging.where] : []),
        ];
        const rows = yield* sql`
          ${summarySelect} WHERE ${sql.and(where)}
          ORDER BY ${paging.orderBy} LIMIT ${paging.limit}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
        return paging.page(rows);
      });

      const expectedOn = sql.literal(EXPECTED_ON("l"));

      /**
       * The supplier invoice lines that bill PO line `l`, by its receipts or ahead of them, and
       * the credit note lines against it: those settling a follow-up of it, or naming its PO when
       * it is the only line there.
       */
      const billingLines = sql`
        SELECT il.invoice_id, il.quantity, il.value, false AS credit
        FROM purchase_invoice_lines il JOIN goods_receipt_lines igl ON igl.id = il.grn_line_id
        WHERE igl.po_line_id = l.id
        UNION ALL
        SELECT il.invoice_id, il.quantity, il.value, false FROM purchase_invoice_lines il
        WHERE il.po_line_id = l.id
        UNION ALL
        SELECT il.invoice_id, 0, il.value, true
        FROM purchase_invoice_lines il JOIN purchase_follow_ups cf ON cf.id = il.follow_up_id
        WHERE cf.po_line_id = l.id
        UNION ALL
        SELECT il.invoice_id, 0, il.value, true
        FROM purchase_invoice_lines il JOIN purchase_invoices ci ON ci.id = il.invoice_id
        WHERE il.charge_po_no = l.po_no AND il.follow_up_id IS NULL AND ci.type = 'credit_note'
          AND l.status <> 'cancelled'
          AND NOT EXISTS (SELECT 1 FROM purchase_order_lines ol
                          WHERE ol.po_no = l.po_no AND ol.id <> l.id AND ol.status <> 'cancelled')
      `;

      const listPurchaseOrderLines = Effect.fn("PurchasingRepo.listPurchaseOrderLines")(function* (
        input: ListPurchaseOrderLinesInput,
      ) {
        const { limit, offset } = input.unpaged
          ? { limit: input.limit ?? 100, offset: input.offset ?? 0 }
          : pageOf(input);
        const where = [
          ...(input.id !== undefined ? [sql`l.id = ${input.id}`] : []),
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.buyerCode ? [sql`s.buyer_code = ${input.buyerCode}`] : []),
          ...(input.poNo ? [sql`l.po_no = ${input.poNo}`] : []),
          ...(input.type ? [sql`po.type = ${input.type}`] : []),
          ...(input.category ? [sql`po.category = ${input.category}`] : []),
          ...(input.partId ? [sql`l.part_id = ${input.partId}`] : []),
          ...(input.worksOrderNo !== undefined
            ? [sql`l.works_order_no = ${input.worksOrderNo}`]
            : []),
          ...(input.salesOrderNo !== undefined ? [sql`lso.order_no = ${input.salesOrderNo}`] : []),
          ...(input.status ? [sql`l.status = ${input.status}`] : []),
          ...(input.outstandingOnly ? [sql`l.status IN ('open', 'part_received')`] : []),
          ...(input.notCancelled ? [sql`l.status <> 'cancelled'`] : []),
          ...(input.dueFrom ? [sql`l.due_on >= ${input.dueFrom}::date`] : []),
          ...(input.dueTo ? [sql`l.due_on <= ${input.dueTo}::date`] : []),
          ...(input.expectedFrom ? [sql`${expectedOn} >= ${input.expectedFrom}::date`] : []),
          ...(input.expectedTo ? [sql`${expectedOn} <= ${input.expectedTo}::date`] : []),
          ...(input.orderedFrom ? [sql`po.order_date >= ${input.orderedFrom}::date`] : []),
          ...(input.orderedTo ? [sql`po.order_date <= ${input.orderedTo}::date`] : []),
          ...(input.unacknowledgedOnly
            ? [sql`l.acknowledged_at IS NULL AND l.status IN ('open', 'part_received')`]
            : []),
          ...(input.collectionStatuses && input.collectionStatuses.length > 0
            ? [sql`l.collection_status IN ${sql.in(input.collectionStatuses)}`]
            : []),
          ...(input.staleBefore
            ? [
                sql`po.type = 'board' AND l.status = 'open' AND l.received_qty = 0`,
                sql`po.order_date < ${input.staleBefore}::date`,
                sql`(lw.wo_no IS NULL OR lw.status IN ('complete', 'cancelled'))`,
                sql`(lso.order_no IS NULL OR lso.status IN ('complete', 'cancelled'))`,
              ]
            : []),
          ...(input.customerFrom ? [sql`lc.code >= ${input.customerFrom}`] : []),
          ...(input.customerTo ? [sql`lc.code <= ${input.customerTo}`] : []),
        ];
        const order =
          input.sortBy === "ordered"
            ? sql`po.order_date, l.po_no, l.line_no`
            : input.sortBy === "expected"
              ? sql`${expectedOn} NULLS LAST, l.po_no, l.line_no`
              : sql`l.due_on NULLS LAST, l.po_no, l.line_no`;
        // The customer and spec a line is for: its sales order line, else its job, else the
        // finished part it buys; the customer is that order's, else the PO's sales order's,
        // else the part's.
        return yield* sql`
            SELECT ${lineColumns}, po.type AS "poType", po.category,
                   po.currency_code AS "currencyCode",
                   po.exchange_rate::float8 AS "exchangeRate",
                   po.supplier_code AS "supplierCode", s.name AS "supplierName",
                   s.phone AS "supplierPhone", ${expectedOn}::text AS "etaOn",
                   eta.eta_part AS "etaPart", eta.eta_on IS NOT NULL AS "etaSet",
                   coalesce(eta.confirmed, false) AS "etaConfirmed",
                   s.buyer_code AS "buyerCode", po.order_date::text AS "orderDate",
                   l.acknowledged_at AS "acknowledgedAt",
                   coalesce(nullif(au.name, ''), au.email) AS "acknowledgedBy",
                   l.expected_value::float8 AS "expectedValue",
                   ${receivedValue}::float8 AS "receivedValue",
                   coalesce((
                     SELECT json_agg(json_build_object('id', pi.id, 'invoiceNo', pi.invoice_no)
                                     ORDER BY pi.invoice_date, pi.id)
                     FROM purchase_invoices pi
                     WHERE pi.id IN (SELECT bl.invoice_id FROM (${billingLines}) bl)
                   ), '[]'::json) AS invoices,
                   iv.qty::float8 AS "invoicedQty", iv.value::float8 AS "invoicedValue",
                   iv.credited::float8 AS "creditedValue",
                   ub.qty::float8 AS "unbilledQty", ub.value::float8 AS "unbilledValue",
                   (ah.qty + rt.qty)::float8 AS "billedNotReceivedQty",
                   (ah.value + rt.value)::float8 AS "billedNotReceivedValue",
                   (l.status = 'complete' AND l.received_qty > 0 AND ub.qty = 0)
                     AS "invoiceComplete",
                   lc.code AS "customerCode", lc.name AS "customerName",
                   ls.item_no AS "specNo", lv.version_no AS "specVersionNo",
                   lso.order_no AS "linkedOrderNo",
                   coalesce(sol.line_no, wsol.line_no) AS "linkedOrderLineNo",
                   coalesce(sol.due_on, wsol.due_on)::text AS "linkedDueOn",
                   coalesce(nullif(coalesce(sol.customer_po, wsol.customer_po), ''),
                            lso.customer_po, '') AS "customerPo",
                   ${sql.literal(
                     palletEstimateSql({
                       set: ["eta.pallets", "ctr.pallets"],
                       outstanding: "greatest(l.quantity - l.received_qty, 0)",
                       palletQty: "pv.pallet_qty",
                       isBoard: "pt.kind = 'board'",
                       stackHeight: "pfl.stack_height",
                     }),
                   )} AS pallets,
                   (CASE WHEN l.price_basis = 'per_msf' AND l.sheet_ft2 IS NOT NULL
                           THEN round(${outstanding} * l.sheet_ft2, 2)
                         WHEN pv.blank_width_16ths > 0 AND pv.blank_length_16ths > 0
                           THEN round(${outstanding} * pv.blank_width_16ths
                                      * pv.blank_length_16ths / 256.0 / 144, 2) END)::float8
                     AS "areaFt2",
                   l.collection_status AS "collectionStatus",
                   ctr.trip_no AS "collectionTripNo", ctr.kind AS "collectionTripKind",
                   ctr.trip_date::text AS "collectionTripDate",
                   coalesce(ctr.collected, false) AS "collectionTripCollected",
                   ${sql.literal(toCollectSql(null))}::float8 AS "toCollectQty",
                   pc.zone_code AS "zoneCode", pc.colour AS "postcodeColour"
            ${lineFrom}
            JOIN purchase_orders po ON po.po_no = l.po_no
            JOIN suppliers s ON s.code = po.supplier_code
            LEFT JOIN po_line_etas eta ON eta.po_line_id = l.id
            LEFT JOIN supplier_addresses csa ON csa.id = po.supplier_address_id
            LEFT JOIN LATERAL (
              ${sql.literal(postCodeEntry("CASE WHEN csa.id IS NULL THEN s.postcode ELSE csa.postcode END"))}
            ) pc ON true
            LEFT JOIN auth_user au ON au.id = l.acknowledged_by
            -- The line's collection trip: the one still to collect it, else the last that did.
            LEFT JOIN LATERAL (
              SELECT ct.trip_no, ct.kind, ct.trip_date, tc.pallets,
                     tc.collected_qty IS NOT NULL AS collected
              FROM trip_collections tc
              JOIN trips ct ON ct.trip_no = tc.trip_no
              WHERE tc.purchase_order_line_id = l.id
              ORDER BY tc.collected_qty IS NULL DESC, ct.trip_date DESC, ct.trip_no DESC
              LIMIT 1
            ) ctr ON true
            -- What the supplier has billed and credited for the line.
            CROSS JOIN LATERAL (
              SELECT coalesce(sum(bl.quantity), 0) AS qty,
                     coalesce(sum(bl.value) FILTER (WHERE NOT bl.credit), 0) AS value,
                     coalesce(-sum(bl.value) FILTER (WHERE bl.credit), 0) AS credited
              FROM (${billingLines}) bl
            ) iv
            -- What of its receipts no invoice bills.
            CROSS JOIN LATERAL (
              SELECT coalesce(sum(rb.unbilled), 0) AS qty,
                     coalesce(sum(${receiptWorth(
                       sql`rb.grn_line_id`,
                       sql`(rb.received - rb.unbilled)`,
                       sql`rb.received`,
                     )}), 0) AS value
              FROM purchase_receipt_billing(NULL) rb
              WHERE rb.po_line_id = l.id AND rb.unbilled > 0
            ) ub
            -- Billed and not come, and billed, sent back and not credited.
            CROSS JOIN LATERAL (
              SELECT coalesce(sum(ba.waiting), 0) AS qty,
                     coalesce(sum(round(ba.value * ba.waiting / ba.quantity, 2)), 0) AS value
              FROM purchase_billed_ahead(NULL) ba WHERE ba.po_line_id = l.id
            ) ah
            CROSS JOIN LATERAL (
              SELECT coalesce(sum(x.qty), 0) AS qty, coalesce(sum(x.value), 0) AS value
              FROM (
                SELECT least(rf.quantity, rr.billed_quantity) AS qty,
                       (SELECT round(sum(b.value) * least(rf.quantity / sum(b.quantity), 1), 2)
                        FROM supplier_return_billing b WHERE b.return_id = rr.id) AS value
                FROM purchase_follow_ups rf JOIN supplier_returns rr ON rr.id = rf.supplier_return_id
                WHERE rf.po_line_id = l.id AND rf.reason = 'returned' AND rf.cleared_at IS NULL
                  AND rr.cancelled_at IS NULL AND NOT rr.retain_stock AND rr.billed_quantity > 0
              ) x
            ) rt
            LEFT JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
            LEFT JOIN works_orders lw ON lw.wo_no = l.works_order_no
            LEFT JOIN sales_order_lines wsol ON wsol.id = job_line_id(lw.sales_order_line_id, lw.split_from_wo_no)
            LEFT JOIN parts lp ON lp.id = coalesce(
              sol.part_id, lw.part_id, CASE WHEN pt.kind = 'finished' THEN pt.id END)
            LEFT JOIN sales_orders lso
              ON lso.order_no = coalesce(sol.order_no, wsol.order_no, po.sales_order_no)
            LEFT JOIN customers lc ON lc.code = coalesce(lso.customer_code, lp.customer_code)
            LEFT JOIN spec_versions lv ON lv.id = lp.spec_version_id
            LEFT JOIN specs ls ON ls.id = lv.spec_id
            -- The item the line itself buys, for its pallet quantity and blank area.
            LEFT JOIN spec_versions pv ON pt.kind = 'finished' AND pv.id = pt.spec_version_id
            LEFT JOIN materials pbm ON pbm.id = pt.material_id
            LEFT JOIN flutes pfl ON pfl.code = pbm.flute_code
            WHERE ${sql.and(where)}
            ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}
          `.pipe(Effect.flatMap(decodeBookLines), Effect.orDie);
      });

      const getBookLine = Effect.fn("PurchasingRepo.getBookLine")(function* (id: number) {
        const [line] = yield* listPurchaseOrderLines({ id, limit: 1 });
        if (!line) return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
        return line;
      });

      const setLineAcknowledged = Effect.fn("PurchasingRepo.setLineAcknowledged")(
        function* (input: { readonly id: number; readonly acknowledged: boolean }) {
          const by = yield* actorId;
          // Acknowledging again keeps the first acknowledgement's time and who recorded it.
          const rows = yield* sql`
          UPDATE purchase_order_lines SET
            acknowledged_at = CASE WHEN ${input.acknowledged}
                                   THEN coalesce(acknowledged_at, now()) END,
            acknowledged_by = CASE WHEN ${input.acknowledged}
                                   THEN coalesce(acknowledged_by, ${by}) END
          WHERE id = ${input.id}
          RETURNING id
        `.pipe(Effect.orDie);
          if (rows.length === 0) {
            return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(input.id) });
          }
          return yield* getBookLine(input.id);
        },
      );

      const setLineExpectedValue = Effect.fn("PurchasingRepo.setLineExpectedValue")(
        function* (input: { readonly id: number; readonly expectedValue: number | null }) {
          const rows = yield* sql`
          UPDATE purchase_order_lines SET expected_value = ${input.expectedValue}
          WHERE id = ${input.id}
          RETURNING id
        `.pipe(Effect.orDie);
          if (rows.length === 0) {
            return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(input.id) });
          }
          return yield* getBookLine(input.id);
        },
      );

      /**
       * Recompute a PO's status from its lines, stop asking the supplier for the rest of any that
       * were cancelled, opened again or have come in full, and bill what it shipped straight to
       * the customer for what arrived.
       */
      const refreshStatus = (poNo: number) =>
        sql`
          UPDATE purchase_orders po SET updated_at = now(), status = (
            SELECT CASE
              WHEN count(*) = 0 THEN 'open'
              WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
              WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
              ELSE 'open' END
            FROM purchase_order_lines l WHERE l.po_no = po.po_no)
          WHERE po.po_no = ${poNo}
        `.pipe(
          Effect.orDie,
          Effect.andThen(settleShortFollowUps(sql, poNo)),
          Effect.andThen(orderLinesOfPo(sql, poNo)),
          Effect.flatMap((lines) => billArrived(sql, invoices, lines)),
        );

      const checkWorksOrder = Effect.fn("PurchasingRepo.checkWorksOrder")(function* (
        woNo: number | null | undefined,
      ) {
        if (woNo === null || woNo === undefined) return;
        const [job] = yield* sql`
          SELECT wo_no AS id, status = 'cancelled' AS cancelled FROM works_orders
          WHERE wo_no = ${woNo}
        `.pipe(
          Effect.flatMap(rowsOf(Schema.Struct({ id: Schema.Int, cancelled: Schema.Boolean }))),
          Effect.orDie,
        );
        if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        if (job.cancelled) {
          return yield* new ValidationFailed({ message: `Job ${woNo} is cancelled` });
        }
      });

      /**
       * The mill scores a board line for job `woNo` buying board part `partId` is ordered
       * with, when the caller does not say: the job's item's, when the part is the item's own
       * mill grade at the sheet width the item is ordered on (its first component's sheet, as
       * Board to order works it out). Empty otherwise, so a second component, an inner sleeve
       * or another board takes none.
       */
      const itemMillScores = Effect.fn("PurchasingRepo.itemMillScores")(function* (
        partId: number,
        woNo: number,
      ) {
        const [row] = yield* sql`
          SELECT v.mill_scores_16ths AS scores
          FROM works_orders w
          JOIN parts fp ON fp.id = w.part_id
          JOIN LATERAL job_design(fp.spec_version_id, w.kept_design) v ON true
          JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          JOIN parts bp ON bp.id = ${partId}
          WHERE w.wo_no = ${woNo}
            AND bp.kind = 'board'
            AND bp.material_id = sm.material_id
            AND bp.deckle_16ths = (CASE
              WHEN coalesce(v.sheet_deckle_16ths, 0) > 0 AND coalesce(v.sheet_chop_16ths, 0) > 0
                THEN v.sheet_deckle_16ths
              ELSE coalesce(v.blank_width_16ths, 0) * greatest(coalesce(v.number_out_deckle, 1), 1)
                   + coalesce(v.trim_deckle_16ths, 0) END)
        `.pipe(Effect.flatMap(decodeMillScores), Effect.orDie);
        return row?.scores ?? [];
      });

      const checkSalesOrder = Effect.fn("PurchasingRepo.checkSalesOrder")(function* (
        orderNo: number | null | undefined,
      ) {
        if (orderNo === null || orderNo === undefined) return;
        const rows = yield* sql`
          SELECT order_no AS id FROM sales_orders WHERE order_no = ${orderNo}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        }
      });

      const checkDeliveryAddress = Effect.fn("PurchasingRepo.checkDeliveryAddress")(function* (
        id: number | null | undefined,
      ) {
        if (id === null || id === undefined) return;
        const rows = yield* sql`SELECT id FROM delivery_addresses WHERE id = ${id}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "DeliveryAddress", key: String(id) });
        }
      });

      /**
       * The delivery address a PO delivered to the customer is kept with: `addressId` when
       * one is named, else null for a back-to-back PO with a sales order, which then goes
       * wherever that order goes (OrderlineBOX `podeladdress` D is a flag, not an address).
       * Refused with neither, and when a back-to-back PO names an address of another
       * customer than its order's.
       */
      const customerDeliveryOf = Effect.fn("PurchasingRepo.customerDeliveryOf")(function* (
        type: string,
        salesOrderNo: number | null,
        addressId: number | null,
      ) {
        const [order] =
          type === "back_to_back" && salesOrderNo !== null
            ? yield* sql`
                SELECT customer_code AS "customerCode" FROM sales_orders
                WHERE order_no = ${salesOrderNo}
              `.pipe(Effect.flatMap(decodeAddressOwners), Effect.orDie)
            : [];
        if (addressId === null) {
          if (order) return null;
          return yield* new ValidationFailed({
            message: "Delivering to the customer needs the customer's delivery address",
          });
        }
        const [address] = yield* sql`
          SELECT customer_code AS "customerCode" FROM delivery_addresses WHERE id = ${addressId}
        `.pipe(Effect.flatMap(decodeAddressOwners), Effect.orDie);
        if (!address) {
          return yield* new NotFound({ entity: "DeliveryAddress", key: String(addressId) });
        }
        if (order && address.customerCode !== order.customerCode) {
          return yield* new ValidationFailed({
            message: `That delivery address is not one of the customer's on order ${salesOrderNo}`,
          });
        }
        return addressId;
      });

      const checkSupplierAddress = Effect.fn("PurchasingRepo.checkSupplierAddress")(function* (
        supplierCode: string,
        id: number | null | undefined,
      ) {
        if (id === null || id === undefined) return;
        const rows = yield* sql`
          SELECT id FROM supplier_addresses WHERE id = ${id} AND supplier_code = ${supplierCode}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (rows.length === 0) {
          return yield* new ValidationFailed({
            message: `Supplier address ${id} is not an address of ${supplierCode}`,
          });
        }
      });

      /** The ft² of board on lines not yet on their PO. */
      const newBoardFt2 = Effect.fn("PurchasingRepo.newBoardFt2")(function* (
        lines: ReadonlyArray<PurchaseOrderLineToRaise>,
      ) {
        const ids = lines.flatMap((line) => (line.partId === undefined ? [] : [line.partId]));
        const areas = yield* sql`
          SELECT id, (deckle_16ths::numeric * chop_16ths / 256 / 144)::float8 AS "sheetFt2"
          FROM parts WHERE kind = 'board' AND id IN ${sql.in(ids.length > 0 ? ids : [0])}
        `.pipe(Effect.flatMap(decodeSheetAreas), Effect.orDie);
        const ft2Of = new Map(areas.map((a) => [a.id, a.sheetFt2]));
        return sum(
          lines.map((line) => {
            const own = line.partId === undefined ? undefined : ft2Of.get(line.partId);
            return own === undefined ? 0 : line.quantity * (line.sheetFt2 ?? own ?? 0);
          }),
        );
      });

      /**
       * The supplier's price per MSF for `ft2` of a board part, in the order's currency: the
       * area band it falls in (the whole order's area, for a supplier whose breaks count that),
       * of its own prices for the grade, else of its linked price book, as the review of the
       * line has it. 0 when the supplier has no price for the grade.
       */
      const supplierBoardPrice = Effect.fn("PurchasingRepo.supplierBoardPrice")(function* (
        supplierCode: string,
        partId: number,
        ft2: number,
        order: LineOrder,
      ) {
        const [price] = yield* sql`
          SELECT sm.currency_code AS "currencyCode", su.board_breaks_per_order AS "breaksPerOrder",
                 ${sql.literal(PRICE_BOOK_CODE)} AS "priceBookCode",
                 coalesce((SELECT json_agg(json_build_object(
                             'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                             'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
                           FROM supplier_material_price_bands b
                           WHERE b.supplier_material_id = sm.id), '[]'::json) AS bands,
                 m.grade, m.flute_code AS "fluteCode",
                 p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          JOIN supplier_materials sm ON sm.material_id = m.id
          JOIN suppliers su ON su.code = sm.supplier_code
          WHERE p.id = ${partId} AND su.code = ${supplierCode}
        `.pipe(Effect.flatMap(decodeBoardPrices), Effect.orDie);
        if (!price) return 0;
        const book =
          price.bands.length === 0 && price.priceBookCode !== null
            ? priceBookBands(yield* quotingSetup.get())(price, price.priceBookCode)
            : { currency: price.currencyCode, bands: price.bands };
        const bands = bandsIn(book.bands, order.rates(book.currency), order.currency);
        return bandPrice(bands, price.breaksPerOrder ? yield* order.boardFt2 : ft2) ?? 0;
      });

      /**
       * The due date proposed for a line entered without one: today plus the purchase lead
       * time (PCKs014), or the next day we are open: goods can't come in while the plant is shut.
       * `null` while the lead time is 0, as at RL Packaging.
       */
      const proposedDueOn = sql`
        SELECT plant_open_day(current_date + purchase_lead_days)::text AS value FROM system_parameters
        WHERE purchase_lead_days > 0
      `.pipe(
        Effect.flatMap(rowsOf(Schema.Struct({ value: Schema.String }))),
        Effect.orDie,
        Effect.map((rows) => rows[0]?.value ?? null),
      );

      /**
       * Check a new line against the PO type and fill its defaults. Returns the row to insert
       * (without po_no and line_no) and the sales order of a back-to-back line.
       */
      const resolveLine = Effect.fn("PurchasingRepo.resolveLine")(function* (
        type: PurchaseOrderType,
        supplierCode: string,
        salesOrderNo: number | null,
        line: PurchaseOrderLineToRaise,
        order: LineOrder,
      ) {
        let part: typeof PartRow.Type | undefined;
        if (line.partId !== undefined) {
          [part] = yield* sql`
            SELECT id, part_no AS "partNo", kind, description, unit_code AS "unitCode",
                   (deckle_16ths::numeric * chop_16ths / 256 / 144)::float8 AS "sheetFt2",
                   material_id AS "materialId"
            FROM parts WHERE id = ${line.partId}
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          if (!part) return yield* new NotFound({ entity: "Part", key: String(line.partId) });
        }
        let soLine: typeof SalesOrderLineRow.Type | undefined;
        if (line.salesOrderLineId !== undefined) {
          [soLine] = yield* sql`
            SELECT id, order_no AS "orderNo", part_id AS "partId", description
            FROM sales_order_lines WHERE id = ${line.salesOrderLineId}
          `.pipe(Effect.flatMap(decodeSalesOrderLines), Effect.orDie);
          if (!soLine) {
            return yield* new NotFound({
              entity: "SalesOrderLine",
              key: String(line.salesOrderLineId),
            });
          }
        }
        const refuse = (message: string) => Effect.fail(new ValidationFailed({ message }));

        if (type !== "tooling" && line.tooling !== undefined) {
          return yield* refuse("Only tooling PO lines buy a die or print plates");
        }
        let tooling: ResolvedToolingLine | null = null;

        if (
          !takesExpenseCoding(type) &&
          [line.expenseDepartment, line.expenseCostCentre, line.expenseNominal].some(
            (v) => v !== undefined && v.trim() !== "",
          )
        ) {
          return yield* refuse("Only sundry lines carry expense coding");
        }
        if (
          !takesPackDetails(type) &&
          (line.packSize !== undefined || (line.supplierRef ?? "").trim() !== "")
        ) {
          return yield* refuse("Only bought-in product lines carry a pack size or supplier ref");
        }

        let priceBasis: PurchasePriceBasis = line.priceBasis ?? "per_unit";
        let sheetFt2: number | null = null;
        let millScores16ths: ReadonlyArray<number> = [];
        let defaultPrice = 0;
        let defaultUnit: string | undefined;
        let packSize = line.packSize ?? null;
        let supplierRef = line.supplierRef ?? "";
        let expenseNominal = line.expenseNominal;
        /**
         * Defaults from the supplier's price on file for a bought-in or stocked sundry part
         * (`supplier_part_prices`).
         */
        const fromPriceOnFile = (partId: number) =>
          sql`
            SELECT spp.price::float8 AS price, spp.unit_code AS "unitCode",
                   spp.pack_size::float8 AS "packSize", spp.supplier_ref AS "supplierRef",
                   su.currency_code AS "currencyCode"
            FROM supplier_part_prices spp JOIN suppliers su ON su.code = spp.supplier_code
            WHERE spp.supplier_code = ${supplierCode} AND spp.part_id = ${partId}
          `.pipe(
            Effect.flatMap(decodePriceOnFile),
            Effect.orDie,
            Effect.map(([onFile]) => {
              if (!onFile) return { defaultPrice, defaultUnit, packSize, supplierRef };
              // The price on file is per its own unit: it applies only in that unit.
              const sameUnit = line.unitCode === undefined || line.unitCode === onFile.unitCode;
              const price = convertPrice(
                onFile.price,
                order.rates(onFile.currencyCode),
                order.currency,
              );
              return {
                defaultPrice: sameUnit && price !== null ? roundPrice(price) : defaultPrice,
                defaultUnit: sameUnit ? onFile.unitCode : defaultUnit,
                packSize: line.packSize ?? onFile.packSize,
                supplierRef: line.supplierRef ?? onFile.supplierRef,
              };
            }),
          );
        switch (type) {
          case "board": {
            if (part?.kind === "roll") {
              // Chipboard rolls: bought by weight for general stock (docs/quoting.md).
              priceBasis = line.priceBasis ?? "per_ton";
              if (priceBasis !== "per_ton") {
                return yield* refuse("Rolls are priced per ton");
              }
              if ((line.unitCode ?? ROLL_UNIT) !== ROLL_UNIT) {
                return yield* refuse("Rolls are ordered by weight, in pounds (LB)");
              }
              if (line.worksOrderNo !== undefined) {
                return yield* refuse("Rolls go to general stock, not to one job");
              }
              if (line.sheetFt2 !== undefined) {
                return yield* refuse("A roll has no sheet area");
              }
              break;
            }
            if (part?.kind !== "board") {
              return yield* refuse("A board PO line needs a board or roll part");
            }
            if (!Number.isInteger(line.quantity)) {
              return yield* refuse("Board is ordered in whole sheets");
            }
            priceBasis = line.priceBasis ?? "per_msf";
            if (priceBasis !== "per_msf") {
              return yield* refuse("Board is priced per MSF");
            }
            // OrderlineBOX "INVALID MATERIAL ENTERED": only a grade the supplier supplies.
            if (part.materialId !== null) {
              const [grade] = yield* sql`
                SELECT m.grade AS value,
                       EXISTS (SELECT 1 FROM supplier_materials sm
                               WHERE sm.supplier_code = ${supplierCode}
                                 AND sm.material_id = m.id AND sm.active) AS supplied
                FROM materials m WHERE m.id = ${part.materialId}
              `.pipe(Effect.flatMap(decodeGrades), Effect.orDie);
              if (grade && !grade.supplied) {
                return yield* refuse(
                  `${supplierCode} does not supply ${describePartNo(part.partNo)}: add the grade to the supplier on Materials, or order it from a supplier that does`,
                );
              }
            }
            sheetFt2 = line.sheetFt2 ?? part.sheetFt2;
            if (line.worksOrderNo !== undefined) {
              millScores16ths =
                line.millScores16ths ?? (yield* itemMillScores(part.id, line.worksOrderNo));
            }
            if (line.price === undefined && part.materialId !== null && sheetFt2 !== null) {
              defaultPrice = yield* supplierBoardPrice(
                supplierCode,
                part.id,
                line.quantity * sheetFt2,
                order,
              );
            }
            break;
          }
          case "stocked_product": {
            // Tape, wrap and the like: stocked, but no item of ours, so no version to check.
            if (part?.kind === "other") {
              ({ defaultPrice, defaultUnit, packSize, supplierRef } = yield* fromPriceOnFile(
                part.id,
              ));
              break;
            }
            if (part?.kind !== "finished") {
              return yield* refuse(
                "A stocked-product PO line needs a finished part or an other stocked part",
              );
            }
            const [spec] = yield* sql`
              SELECT v.bought_in AS "boughtIn", v.bought_in_type AS "boughtInType",
                     sp.item_no AS "specNo", v.version_no AS "versionNo",
                     sp.latest_version AS "latestVersionNo",
                     lp.id AS "latestPartId", lp.part_no AS "latestPartNo"
              FROM parts p
              JOIN spec_versions v ON v.id = p.spec_version_id
              JOIN specs sp ON sp.id = v.spec_id
              LEFT JOIN spec_versions lv ON lv.spec_id = sp.id AND lv.version_no = sp.latest_version
              LEFT JOIN parts lp ON lp.spec_version_id = lv.id
              WHERE p.id = ${part.id}
            `.pipe(Effect.flatMap(decodeBoughtIn), Effect.orDie);
            // OrderlineBOX: "NOT A PURCHASED PRODUCT".
            if (!spec?.boughtIn || spec.boughtInType !== "receive_to_stock") {
              return yield* refuse(
                `${part.partNo} is not a purchased product: its item is not bought in to receive to stock`,
              );
            }
            if (spec.versionNo < spec.latestVersionNo && !line.acceptOlderVersion) {
              return yield* new NotLatestSpecVersion({
                partId: part.id,
                partNo: part.partNo,
                specNo: spec.specNo,
                versionNo: spec.versionNo,
                latestVersionNo: spec.latestVersionNo,
                latestPartId: spec.latestPartId,
                latestPartNo: spec.latestPartNo,
                message: `${part.partNo} is not the latest version of the item; ${itemNumber(spec.specNo, spec.latestVersionNo)} is`,
              });
            }
            ({ defaultPrice, defaultUnit, packSize, supplierRef } = yield* fromPriceOnFile(
              part.id,
            ));
            break;
          }
          case "back_to_back": {
            if (!soLine) {
              return yield* refuse("A back-to-back PO line needs the sales order line");
            }
            if (salesOrderNo !== null && soLine.orderNo !== salesOrderNo) {
              return yield* refuse(
                `Sales order line ${soLine.id} is on order ${soLine.orderNo}, not ${salesOrderNo}`,
              );
            }
            if (part && part.id !== soLine.partId) {
              return yield* refuse("The part must be the sales order line's part");
            }
            if (!part) {
              [part] = yield* sql`
                SELECT id, part_no AS "partNo", kind, description, unit_code AS "unitCode",
                       NULL::float8 AS "sheetFt2", material_id AS "materialId"
                FROM parts WHERE id = ${soLine.partId}
              `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
            }
            // The supplier's price, unit, pack size and part reference on file fill blanks.
            if (part) {
              ({ defaultPrice, defaultUnit, packSize, supplierRef } = yield* fromPriceOnFile(
                part.id,
              ));
            }
            break;
          }
          case "tooling": {
            if (line.tooling === undefined) {
              return yield* refuse("A tooling PO line needs its die or print plates");
            }
            if (part || line.salesOrderLineId !== undefined) {
              return yield* refuse("A tooling PO line takes no part or order line");
            }
            tooling = yield* resolveToolingLine(sql, line.tooling);
            if (expenseNominal === undefined) {
              const [supplier] = yield* sql`
                SELECT default_nominal AS "defaultNominal" FROM suppliers
                WHERE code = ${supplierCode}
              `.pipe(Effect.flatMap(decodeNominals), Effect.orDie);
              expenseNominal = supplier?.defaultNominal ?? "";
            }
            break;
          }
          case "sundry": {
            if (part && part.kind !== "other") {
              return yield* refuse("A sundry PO line takes no part or an 'other' part");
            }
            if (!part && (line.description ?? "").trim() === "") {
              return yield* refuse("A non-stocked line needs a description");
            }
            // A stocked part (ink, say) takes the supplier's price and unit on file. Sundry
            // lines carry no pack size or supplier ref.
            if (part) ({ defaultPrice, defaultUnit } = yield* fromPriceOnFile(part.id));
            if (expenseNominal === undefined) {
              const [supplier] = yield* sql`
                SELECT default_nominal AS "defaultNominal" FROM suppliers
                WHERE code = ${supplierCode}
              `.pipe(Effect.flatMap(decodeNominals), Effect.orDie);
              expenseNominal = supplier?.defaultNominal ?? "";
            }
            break;
          }
        }
        if (type !== "board" && priceBasis !== "per_unit") {
          return yield* refuse("Only board and roll lines are priced per MSF or per ton");
        }
        if (line.discountPct !== undefined && line.discountPct > 100) {
          return yield* refuse("A discount cannot exceed 100%");
        }
        const unitCode =
          priceBasis === "per_ton"
            ? ROLL_UNIT
            : (line.unitCode ?? defaultUnit ?? part?.unitCode ?? "EAC");
        yield* references.check("unitCode", "unit", unitCode);
        yield* checkWorksOrder(line.worksOrderNo);
        return {
          salesOrderNo: soLine?.orderNo ?? null,
          needIds: tooling?.needIds ?? [],
          row: {
            ...(tooling === null ? {} : tooling.columns),
            part_id: part?.id ?? null,
            description:
              line.description ??
              part?.description ??
              soLine?.description ??
              tooling?.description ??
              "",
            quantity: line.quantity,
            unit_code: unitCode,
            price: line.price ?? defaultPrice,
            price_basis: priceBasis,
            sheet_ft2: sheetFt2,
            discount_pct: line.discountPct ?? 0,
            due_on: line.dueOn ?? (yield* proposedDueOn),
            works_order_no: line.worksOrderNo ?? null,
            sales_order_line_id: line.salesOrderLineId ?? null,
            expense_department: (line.expenseDepartment ?? "").trim(),
            expense_cost_centre: (line.expenseCostCentre ?? "").trim(),
            expense_nominal: (expenseNominal ?? "").trim(),
            pack_size: packSize,
            supplier_ref: supplierRef.trim(),
            job_operation_id: line.jobOperation?.id ?? null,
            step_qty_each: line.jobOperation?.qtyEach ?? 1,
            in_sheets: line.jobOperation?.inSheets ?? false,
            mill_scores_16ths: [...millScores16ths],
            with_mill_scores: line.withMillScores ?? true,
          },
        };
      });

      const insertLine = (poNo: number, lineNo: number, row: Record<string, unknown>) =>
        sql`
          INSERT INTO purchase_order_lines ${sql.insert({ ...row, po_no: poNo, line_no: lineNo })}
          RETURNING id
        `.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
          Effect.map((rows) => rows[0]!.id),
        );

      const lockHeader = Effect.fn("PurchasingRepo.lockHeader")(function* (poNo: number) {
        const [header] = yield* sql`
          SELECT po_no AS "poNo", type, supplier_code AS "supplierCode",
                 currency_code AS "currencyCode", exchange_rate::float8 AS "exchangeRate",
                 deliver_to AS "deliverTo",
                 customer_delivery_address_id AS "customerDeliveryAddressId",
                 sales_order_no AS "salesOrderNo", status, category,
                 to_char(printed_at, 'YYYY-MM-DD') AS "printedAt"
          FROM purchase_orders WHERE po_no = ${poNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeHeaderLocks), Effect.orDie);
        if (!header) return yield* new NotFound({ entity: "PurchaseOrder", key: String(poNo) });
        return header;
      });

      /** A PO's currency, at its own rate when it has one, and the rates to convert into it at. */
      const orderMoney = (currencyCode: string, exchangeRate: number | null) =>
        buyingRates(sql).pipe(
          Effect.map((rates) => ({
            rates,
            currency: {
              currencyCode,
              exchangeRate: exchangeRate ?? rates(currencyCode).exchangeRate,
            },
          })),
        );

      /** A PO as a line being added to it is priced for. */
      const orderAddedTo = Effect.fn("PurchasingRepo.orderAddedTo")(function* (
        header: typeof HeaderLockRow.Type,
        line: PurchaseOrderLineToRaise,
      ) {
        return {
          ...(yield* orderMoney(header.currencyCode, header.exchangeRate)),
          boardFt2: Effect.all([boardFt2OnOrder(sql, header.poNo), newBoardFt2([line])]).pipe(
            Effect.map(sum),
          ),
        } satisfies LineOrder;
      });

      const lockLines = (ids: ReadonlyArray<number>) =>
        sql`
          SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo", po.type AS "poType",
                 l.part_id AS "partId", l.quantity::float8 AS quantity,
                 l.received_qty::float8 AS "receivedQty", l.price_basis AS "priceBasis",
                 l.works_order_no AS "worksOrderNo", l.status, ${unitCost}::float8 AS "unitCost",
                 (CASE WHEN ${isLot} THEN ${lineValue} END)::float8 AS "lotValue",
                 (CASE WHEN ${isLot} THEN ${creditedQty} ELSE 0 END)::float8 AS "creditedQty",
                 coalesce(po.exchange_rate, 1)::float8 AS "exchangeRate",
                 su.board_tolerance_pct::float8 AS "tolerancePct",
                 l.unit_code AS "unitCode",
                 l.job_operation_id AS "jobOperationId", l.step_qty_each::float8 AS "stepQtyEach",
                 to_char(po.printed_at, 'YYYY-MM-DD') AS "printedAt",
                 l.mill_scores_16ths AS "millScores16ths",
                 (SELECT lp.kind FROM parts lp WHERE lp.id = l.part_id) AS "partKind",
                 ${palletQty} AS "palletQty"
          FROM purchase_order_lines l
          JOIN purchase_orders po ON po.po_no = l.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          WHERE l.id IN ${sql.in(ids)}
          FOR UPDATE OF l
        `.pipe(Effect.flatMap(decodeLineLocks), Effect.orDie);

      /**
       * Passes work back from a supplier on to its job: the step it was for is booked and, once
       * the line is complete, done; a job whose whole item was bought is completed.
       */
      const passOnReturn = (
        line: typeof LineLockRow.Type,
        back: { readonly good: number; readonly damaged: number; readonly complete: boolean },
      ) => {
        if (line.jobOperationId !== null) {
          return returnWork(sql, {
            operationId: line.jobOperationId,
            goodQty: qty(back.good * line.stepQtyEach),
            scrapQty: qty(back.damaged * line.stepQtyEach),
            complete: back.complete,
          });
        }
        if (line.poType === "back_to_back" && line.worksOrderNo !== null) {
          return returnWholeItem(sql, { woNo: line.worksOrderNo, complete: back.complete });
        }
        return Effect.void;
      };

      const lockLine = Effect.fn("PurchasingRepo.lockLine")(function* (id: number) {
        const [line] = yield* lockLines([id]);
        if (!line) return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(id) });
        return line;
      });

      /** A printed order is locked against changes until it is unlocked (PCKs016). */
      const refuseWhilePrinted = (poNo: number, printedAt: string | null) =>
        printedAt === null
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "PurchaseOrder",
                key: String(poNo),
                message: `PO ${poNo} was printed on ${printedAt} and is locked: unlock it before changing it`,
              }),
            );

      /** Refuses a save of a PO's own fields or charges made over a colleague's (`Opened`). */
      const refuseOrderChanged = Effect.fn("PurchasingRepo.refuseOrderChanged")(function* (
        poNo: number,
        saving: { readonly opened?: Readonly<Record<string, unknown>> | undefined },
      ) {
        if (saving.opened === undefined) return;
        yield* refuseChanged(
          { entity: "PurchaseOrder", key: String(poNo) },
          saving,
          yield* getPurchaseOrder(poNo).pipe(Effect.orDie),
        );
      });

      const createPurchaseOrder = Effect.fn("PurchasingRepo.createPurchaseOrder")(
        function* (input: CreatePurchaseOrderInput) {
          yield* holdNumbers(sql, "purchase");
          const [supplier] = yield* sql`
            SELECT code, currency_code AS "currencyCode", inactive
            FROM suppliers WHERE code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
          if (!supplier) {
            return yield* new NotFound({ entity: "Supplier", key: input.supplierCode });
          }
          if (supplier.inactive) {
            return yield* new InvalidState({
              entity: "Supplier",
              key: supplier.code,
              message: "The supplier is inactive",
            });
          }
          yield* checkSupplierAddress(supplier.code, input.supplierAddressId);
          const deliverTo = input.deliverTo ?? "company";
          yield* checkDeliveryAddress(input.customerDeliveryAddressId);
          yield* checkSalesOrder(input.salesOrderNo);
          const currencyCode = input.currencyCode ?? supplier.currencyCode;
          yield* references.check("currencyCode", "currency", currencyCode);
          if (input.exchangeRate !== undefined && currencyCode === HOME_CURRENCY) {
            return yield* new ValidationFailed({
              message: `A ${HOME_CURRENCY} purchase order takes no exchange rate`,
            });
          }

          const order: LineOrder = {
            ...(yield* orderMoney(currencyCode, input.exchangeRate ?? null)),
            boardFt2: newBoardFt2(input.lines ?? []),
          };
          let salesOrderNo = input.salesOrderNo ?? null;
          const rows: Array<Record<string, unknown>> = [];
          const needsOf: Array<ReadonlyArray<number>> = [];
          for (const line of input.lines ?? []) {
            const resolved = yield* resolveLine(
              input.type,
              supplier.code,
              salesOrderNo,
              line,
              order,
            );
            if (input.type === "back_to_back") salesOrderNo ??= resolved.salesOrderNo;
            rows.push(resolved.row);
            needsOf.push(resolved.needIds);
          }
          const needIds = needsOf.flat();
          if (new Set(needIds).size !== needIds.length) {
            return yield* new ValidationFailed({
              message: "The same tooling to order is on two lines",
            });
          }

          // Decided once the lines have named the sales order a back-to-back PO is for.
          const customerDeliveryAddressId =
            deliverTo === "customer"
              ? yield* customerDeliveryOf(
                  input.type,
                  salesOrderNo,
                  input.customerDeliveryAddressId ?? null,
                )
              : (input.customerDeliveryAddressId ?? null);

          const poNo = yield* sequences.next("purchase");
          yield* sql`
            INSERT INTO purchase_orders ${sql.insert({
              po_no: poNo,
              type: input.type,
              category: input.category ?? defaultCategory[input.type],
              supplier_code: supplier.code,
              supplier_address_id: input.supplierAddressId ?? null,
              deliver_to: deliverTo,
              customer_delivery_address_id: customerDeliveryAddressId,
              sales_order_no: salesOrderNo,
              currency_code: currencyCode,
              exchange_rate: input.exchangeRate ?? null,
              notes: input.notes ?? "",
              created_by: yield* actorId,
              ...(input.orderDate === undefined ? {} : { order_date: input.orderDate }),
            })}
          `.pipe(Effect.orDie);
          for (const [index, row] of rows.entries()) {
            const lineId = yield* insertLine(poNo, index + 1, row);
            if (needsOf[index]!.length > 0) yield* attachNeeds(sql, lineId, needsOf[index]!);
          }
          return yield* getPurchaseOrder(poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * The supplier a PO is moved to, when it can still move: never sent, nothing received or
       * billed. Its prices are kept, never converted, so they must be in the new one's currency.
       */
      const supplierToMoveTo = Effect.fn("PurchasingRepo.supplierToMoveTo")(function* (
        header: typeof HeaderLockRow.Type,
        code: string,
      ) {
        const refuse = (message: string) =>
          new InvalidState({ entity: "PurchaseOrder", key: String(header.poNo), message });
        const [supplier] = yield* sql`
          SELECT code, currency_code AS "currencyCode", inactive FROM suppliers WHERE code = ${code}
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
        if (!supplier) return yield* new NotFound({ entity: "Supplier", key: code });
        if (supplier.inactive) return yield* refuse(`${supplier.code} is inactive`);
        const order = yield* getPurchaseOrder(header.poNo);
        const lines = order.lines.filter((l) => l.status !== "cancelled");
        if (order.status !== "open") {
          return yield* refuse(`PO ${header.poNo} is ${order.status}: its supplier stays`);
        }
        if (order.sends.length > 0) {
          return yield* refuse(
            `PO ${header.poNo} has been sent to ${order.supplierName}: cancel it with them and raise a new one`,
          );
        }
        if (
          order.receipts.length > 0 ||
          lines.some((l) => l.receivedQty > 0 || l.sentQty > 0) ||
          order.charges.some((c) => c.invoiceId !== null) ||
          order.followUps.some((f) => f.reason === "billed_not_received")
        ) {
          return yield* refuse(
            `PO ${header.poNo} has goods or an invoice against it: its supplier stays`,
          );
        }
        if (lines.some((l) => l.priceBasis !== "per_unit")) {
          return yield* refuse(
            `PO ${header.poNo} has board on it, priced and graded for ${order.supplierName}: take its lines off first`,
          );
        }
        if (
          supplier.currencyCode !== header.currencyCode &&
          (lines.length > 0 || order.charges.length > 0)
        ) {
          return yield* refuse(
            `${supplier.code} sells in ${supplier.currencyCode} and PO ${header.poNo} is priced in ${header.currencyCode}: take its lines and charges off first`,
          );
        }
        return supplier;
      });

      const updatePurchaseOrder = Effect.fn("PurchasingRepo.updatePurchaseOrder")(
        function* (input: UpdatePurchaseOrderInput) {
          const header = yield* lockHeader(input.poNo);
          yield* refuseWhilePrinted(header.poNo, header.printedAt);
          yield* refuseOrderChanged(input.poNo, input);
          const supplier =
            input.supplierCode === undefined || input.supplierCode === header.supplierCode
              ? null
              : yield* supplierToMoveTo(header, input.supplierCode);
          yield* checkSupplierAddress(
            supplier?.code ?? header.supplierCode,
            input.supplierAddressId,
          );
          const deliverTo = input.deliverTo ?? header.deliverTo;
          yield* checkDeliveryAddress(input.customerDeliveryAddressId);
          yield* checkSalesOrder(input.salesOrderNo);
          const patch: Record<string, unknown> = {};
          const currencyCode = supplier?.currencyCode ?? header.currencyCode;
          if (supplier) {
            patch.supplier_code = supplier.code;
            // The address was the other supplier's.
            patch.supplier_address_id = null;
            if (currencyCode !== header.currencyCode) {
              patch.currency_code = currencyCode;
              patch.exchange_rate = null;
            }
          }
          if (
            deliverTo === "customer" &&
            (input.deliverTo !== undefined ||
              input.customerDeliveryAddressId !== undefined ||
              input.salesOrderNo !== undefined)
          ) {
            // The address it names, or already has; null follows its sales order.
            patch.customer_delivery_address_id = yield* customerDeliveryOf(
              header.type,
              input.salesOrderNo === undefined ? header.salesOrderNo : input.salesOrderNo,
              input.customerDeliveryAddressId === undefined
                ? header.customerDeliveryAddressId
                : input.customerDeliveryAddressId,
            );
          } else if (input.customerDeliveryAddressId !== undefined) {
            patch.customer_delivery_address_id = input.customerDeliveryAddressId;
          } else if (input.deliverTo !== undefined && header.deliverTo === "customer") {
            // Off the customer's address: a later switch back starts from the order's again.
            patch.customer_delivery_address_id = null;
          }
          if (input.notes !== undefined) patch.notes = input.notes;
          if (input.supplierAddressId !== undefined) {
            patch.supplier_address_id = input.supplierAddressId;
          }
          if (input.deliverTo !== undefined) patch.deliver_to = input.deliverTo;
          if (input.salesOrderNo !== undefined) patch.sales_order_no = input.salesOrderNo;
          if (input.exchangeRate !== undefined) {
            if (input.exchangeRate !== null && currencyCode === HOME_CURRENCY) {
              return yield* new ValidationFailed({
                message: `A ${HOME_CURRENCY} purchase order takes no exchange rate`,
              });
            }
            patch.exchange_rate = input.exchangeRate;
          }
          // A supplier's invoice counts in Canadian dollars at its PO's rate.
          if ("exchange_rate" in patch && patch.exchange_rate !== header.exchangeRate) {
            const [counted] = yield* sql<{ invoiceNo: string }>`
              SELECT pi.invoice_no AS "invoiceNo"
              FROM purchase_invoices pi
              JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
              LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
              LEFT JOIN purchase_order_lines l ON l.id = gl.po_line_id
              WHERE coalesce(l.po_no, il.charge_po_no) = ${input.poNo}
                AND pi.accounting_date < open_period_start()
              ORDER BY pi.id LIMIT 1
            `.pipe(Effect.orDie);
            if (counted) {
              return yield* new InvalidState({
                entity: "PurchaseOrder",
                key: String(input.poNo),
                message: `Supplier invoice ${counted.invoiceNo} counts at PO ${input.poNo}'s exchange rate in a closed accounting period, so the rate stays`,
              });
            }
          }
          if (Object.keys(patch).length > 0) {
            yield* sql`
              UPDATE purchase_orders SET ${sql.update(patch)}, updated_at = now()
              WHERE po_no = ${input.poNo}
            `.pipe(Effect.orDie);
          }
          return yield* getPurchaseOrder(input.poNo);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setPurchaseOrderCharges = Effect.fn("PurchasingRepo.setPurchaseOrderCharges")(
        function* (
          poNo: number,
          charges: ReadonlyArray<PurchaseOrderChargeInput>,
          opened?: Readonly<Record<string, unknown>>,
        ) {
          const header = yield* lockHeader(poNo);
          yield* refuseWhilePrinted(header.poNo, header.printedAt);
          yield* refuseOrderChanged(poNo, { opened });
          const refuse = (message: string) =>
            new InvalidState({ entity: "PurchaseOrder", key: String(poNo), message });
          if (header.status === "cancelled") {
            return yield* refuse(`PO ${poNo} is cancelled: it takes no charges`);
          }
          // Locked, then read in a later statement: an invoice billing one locks it as well.
          yield* sql`
            SELECT id FROM purchase_order_charges WHERE po_no = ${poNo} ORDER BY id FOR UPDATE
          `.pipe(Effect.orDie);
          const had = (yield* getPurchaseOrder(poNo)).charges;
          const kept = charges.map((charge) => had.find((c) => c.id === charge.id));
          const missing = charges.find((c, i) => c.id !== undefined && !kept[i]);
          if (missing) {
            return yield* new NotFound({ entity: "PurchaseOrderCharge", key: String(missing.id) });
          }
          for (const old of had) {
            if (old.invoiceNo === null) continue;
            const now = charges.find((c) => c.id === old.id);
            if (
              !now ||
              now.description.trim() !== old.description ||
              Math.abs(now.value - (old.value ?? 0)) >= 0.005 ||
              (now.chargeType ?? null) !== old.chargeType
            ) {
              return yield* refuse(
                `"${old.description}" is on supplier invoice ${old.invoiceNo}: take it off the invoice before changing it`,
              );
            }
          }
          const [supplier] = yield* sql`
            SELECT default_nominal AS value FROM suppliers WHERE code = ${header.supplierCode}
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ value: Schema.String }))),
            ),
            Effect.orDie,
          );
          const typeNominals = yield* sql`
            SELECT code, coalesce(attributes ->> 'nominal', '') AS nominal
            FROM reference_codes WHERE kind = 'supplier_charge'
          `.pipe(
            Effect.flatMap(
              Schema.decodeUnknownEffect(
                Schema.Array(Schema.Struct({ code: Schema.String, nominal: Schema.String })),
              ),
            ),
            Effect.orDie,
          );
          const stay = new Set(charges.flatMap((c) => c.id ?? []));
          const gone = had.filter((c) => !stay.has(c.id)).map((c) => c.id);
          if (gone.length > 0) {
            yield* sql`DELETE FROM purchase_order_charges WHERE id IN ${sql.in(gone)}`.pipe(
              Effect.orDie,
            );
          }
          for (const [i, charge] of charges.entries()) {
            const old = kept[i];
            const chargeType = charge.chargeType ?? null;
            // One it has already may be a charge retired since.
            if (chargeType !== (old?.chargeType ?? null)) {
              yield* references.check("chargeType", "supplier_charge", chargeType);
            }
            const nominal =
              charge.nominal?.trim() ??
              // Its own while it is the same kind of charge; another kind brings another account.
              (old?.chargeType === chargeType ? old.nominal : undefined) ??
              (typeNominals.find((t) => t.code === chargeType)?.nominal || supplier!.value);
            const row = {
              charge_type: chargeType,
              description: charge.description.trim(),
              value: qty(charge.value),
              nominal,
            };
            yield* (
              old
                ? sql`UPDATE purchase_order_charges SET ${sql.update(row)} WHERE id = ${old.id}`
                : sql`INSERT INTO purchase_order_charges
                    ${sql.insert({ ...row, po_no: poNo, created_by: yield* actorId })}`
            ).pipe(Effect.orDie);
          }
          yield* sql`UPDATE purchase_orders SET updated_at = now() WHERE po_no = ${poNo}`.pipe(
            Effect.orDie,
          );
          return yield* getPurchaseOrder(poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const addPurchaseOrderLine = Effect.fn("PurchasingRepo.addPurchaseOrderLine")(
        function* (poNo: number, line: PurchaseOrderLineToRaise) {
          const header = yield* lockHeader(poNo);
          yield* refuseWhilePrinted(header.poNo, header.printedAt);
          const resolved = yield* resolveLine(
            header.type as PurchaseOrderType,
            header.supplierCode,
            header.salesOrderNo,
            line,
            yield* orderAddedTo(header, line),
          );
          const [next] = yield* sql`
            SELECT coalesce(max(line_no), 0) + 1 AS value
            FROM purchase_order_lines WHERE po_no = ${poNo}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          const id = yield* insertLine(poNo, next!.value, resolved.row);
          if (resolved.needIds.length > 0) yield* attachNeeds(sql, id, resolved.needIds);
          yield* refreshStatus(poNo);
          return yield* findLine(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const updatePurchaseOrderLine = Effect.fn("PurchasingRepo.updatePurchaseOrderLine")(
        function* (input: UpdatePurchaseOrderLineInput) {
          const line = yield* lockLine(input.id);
          const key = String(line.id);
          // The job a sundry is bought for is our own costing, and is not on the supplier's copy.
          const onlyJob =
            line.poType === "sundry" &&
            line.partId === null &&
            line.jobOperationId === null &&
            Object.entries(input).every(
              ([field, value]) =>
                field === "id" ||
                field === "opened" ||
                field === "worksOrderNo" ||
                value === undefined,
            );
          if (!onlyJob) yield* refuseWhilePrinted(line.poNo, line.printedAt);
          if (input.opened !== undefined) {
            const { lines } = yield* getPurchaseOrder(line.poNo).pipe(Effect.orDie);
            yield* refuseChanged(
              { entity: "PurchaseOrderLine", key },
              input,
              lines.find((l) => l.id === line.id) ?? line,
            );
          }
          if (line.status === "cancelled") {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key,
              message: "The line is cancelled",
            });
          }
          if (
            line.jobOperationId !== null &&
            input.worksOrderNo !== undefined &&
            input.worksOrderNo !== line.worksOrderNo
          ) {
            return yield* new ValidationFailed({
              message: "An outwork line stays with the job it was raised for",
            });
          }
          const patch: Record<string, unknown> = {};
          const quantity = input.quantity ?? line.quantity;
          if (input.quantity !== undefined) {
            if (input.quantity < line.receivedQty) {
              return yield* new ValidationFailed({
                message: `The quantity cannot go below the ${line.receivedQty} already received`,
              });
            }
            if (line.partKind === "board" && !Number.isInteger(input.quantity)) {
              return yield* new ValidationFailed({ message: "Board is ordered in whole sheets" });
            }
            patch.quantity = input.quantity;
          }
          if (line.status === "complete") {
            // Changing the quantity of a complete line never reopens it by accident.
            if (input.quantity !== undefined || input.reopen) {
              if (!input.reopen || quantity <= line.receivedQty) {
                return yield* new InvalidState({
                  entity: "PurchaseOrderLine",
                  key,
                  message:
                    "The line is complete: pass reopen with a quantity above the received quantity",
                });
              }
              patch.status = line.receivedQty > 0 ? "part_received" : "open";
              patch.completed_at = null;
              // The receipts that closed it no longer do: cancelling a later one leaves it open.
              yield* sql`
                UPDATE goods_receipt_lines SET mark_complete = false
                WHERE po_line_id = ${line.id} AND mark_complete
              `.pipe(Effect.orDie);
            }
          } else if (input.quantity !== undefined) {
            if (line.receivedQty > 0 && quantity <= line.receivedQty) {
              patch.status = "complete";
              patch.completed_at = new Date();
            } else {
              patch.status = line.receivedQty > 0 ? "part_received" : "open";
            }
          }
          if (input.sheetFt2 !== undefined) {
            if (line.priceBasis !== "per_msf") {
              return yield* new ValidationFailed({
                message: "Only lines priced per MSF have a sheet area",
              });
            }
            patch.sheet_ft2 = input.sheetFt2;
          }
          if (line.priceBasis === "per_ton") {
            if (input.unitCode !== undefined && input.unitCode !== ROLL_UNIT) {
              return yield* new ValidationFailed({
                message: "Rolls are ordered by weight, in pounds (LB)",
              });
            }
            if (input.worksOrderNo !== undefined && input.worksOrderNo !== null) {
              return yield* new ValidationFailed({
                message: "Rolls go to general stock, not to one job",
              });
            }
          }
          if (input.discountPct !== undefined) {
            if (input.discountPct > 100) {
              return yield* new ValidationFailed({ message: "A discount cannot exceed 100%" });
            }
            patch.discount_pct = input.discountPct;
          }
          const expense = {
            expense_department: input.expenseDepartment,
            expense_cost_centre: input.expenseCostCentre,
            expense_nominal: input.expenseNominal,
          };
          for (const [column, value] of Object.entries(expense)) {
            if (value === undefined) continue;
            if (!takesExpenseCoding(line.poType) && value.trim() !== "") {
              return yield* new ValidationFailed({
                message: "Only sundry lines carry expense coding",
              });
            }
            patch[column] = value.trim();
          }
          if (input.packSize !== undefined || input.supplierRef !== undefined) {
            const setting = (input.packSize ?? null) !== null || (input.supplierRef ?? "") !== "";
            if (setting && !takesPackDetails(line.poType)) {
              return yield* new ValidationFailed({
                message: "Only bought-in product lines carry a pack size or supplier ref",
              });
            }
            if (input.packSize !== undefined) patch.pack_size = input.packSize;
            if (input.supplierRef !== undefined) patch.supplier_ref = input.supplierRef.trim();
          }
          yield* references.check("unitCode", "unit", input.unitCode);
          yield* checkWorksOrder(input.worksOrderNo);
          if (input.description !== undefined) patch.description = input.description;
          if (input.unitCode !== undefined) patch.unit_code = input.unitCode;
          // Counted another way (1 LOT for 1,000 boxes), an outwork line still covers as much
          // of its job step.
          if (
            line.jobOperationId !== null &&
            input.unitCode !== undefined &&
            input.unitCode !== line.unitCode
          ) {
            if (line.receivedQty > 0) {
              return yield* new ValidationFailed({
                message: "The unit cannot change once work has come back",
              });
            }
            patch.step_qty_each = (line.quantity * line.stepQtyEach) / quantity;
          }
          if (input.price !== undefined) patch.price = input.price;
          if (input.dueOn !== undefined) patch.due_on = input.dueOn;
          if (input.worksOrderNo !== undefined) patch.works_order_no = input.worksOrderNo;
          // A line given another job goes with that job's item code when next printed. A sundry has none.
          if (
            input.worksOrderNo !== undefined &&
            input.worksOrderNo !== line.worksOrderNo &&
            line.poType !== "sundry"
          ) {
            patch.sent_item_code = null;
          }
          // A board line moved to another job takes that job's item's mill scores.
          let millScores: ReadonlyArray<number> = line.millScores16ths;
          if (
            input.worksOrderNo !== undefined &&
            input.worksOrderNo !== line.worksOrderNo &&
            line.priceBasis === "per_msf" &&
            line.partId !== null
          ) {
            millScores =
              input.worksOrderNo === null
                ? []
                : yield* itemMillScores(line.partId, input.worksOrderNo);
            patch.mill_scores_16ths = [...millScores];
          }
          if (input.withMillScores !== undefined) {
            if (millScores.length === 0) {
              return yield* new ValidationFailed({
                message:
                  "This line's sheets have no mill scores to order with: only a board line for a job whose item has mill scores does",
              });
            }
            patch.with_mill_scores = input.withMillScores;
          }
          if (input.tooling !== undefined) {
            if (line.poType !== "tooling") {
              return yield* new ValidationFailed({
                message: "Only tooling PO lines buy a die or print plates",
              });
            }
            if (line.receivedQty > 0) {
              return yield* new InvalidState({
                entity: "PurchaseOrderLine",
                key,
                message: "The die or plates came in already: change the tooling record instead",
              });
            }
            const tooling = yield* resolveToolingLine(sql, input.tooling, line.id);
            Object.assign(patch, tooling.columns);
            yield* attachNeeds(sql, line.id, tooling.needIds);
          }
          if (Object.keys(patch).length > 0) {
            yield* sql`
              UPDATE purchase_order_lines SET ${sql.update(patch)} WHERE id = ${line.id}
            `.pipe(
              Effect.orDie,
              tellingLateArrivals(sql, input.dueOn === undefined ? [] : [line.id]),
            );
            yield* refreshStatus(line.poNo);
            // Cut down to what has already come back: the line, and its step, are done.
            if (patch.status === "complete") {
              yield* passOnReturn(line, { good: 0, damaged: 0, complete: true });
            }
          }
          return yield* findLine(line.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const completePurchaseOrderLine = Effect.fn("PurchasingRepo.completePurchaseOrderLine")(
        function* (id: number, askForRest = true) {
          const line = yield* lockLine(id);
          if (line.status === "cancelled") {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(id),
              message: "The line is cancelled",
            });
          }
          if (line.status !== "complete") {
            yield* sql`
              UPDATE purchase_order_lines SET status = 'complete', completed_at = now()
              WHERE id = ${id}
            `.pipe(Effect.orDie);
            if (askForRest) {
              yield* flagIfShort({
                ...line,
                // With no receipt booked, what was shipped direct is all there is to go by.
                receivedQty: line.receivedQty > 0 ? line.receivedQty : yield* deliveredDirect(id),
                grnLineId: null,
              });
            }
            yield* refreshStatus(line.poNo);
            if (line.receivedQty > 0) {
              yield* passOnReturn(line, { good: 0, damaged: 0, complete: true });
            }
          }
          return yield* findLine(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancelPurchaseOrderLine = Effect.fn("PurchasingRepo.cancelPurchaseOrderLine")(
        function* (id: number) {
          const line = yield* lockLine(id);
          if (line.receivedQty > 0) {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(id),
              message: `${line.receivedQty} has been received; complete the line instead`,
            });
          }
          if (line.status !== "cancelled") {
            yield* sql`
              UPDATE purchase_order_lines SET status = 'cancelled', completed_at = now()
              WHERE id = ${id}
            `.pipe(Effect.orDie);
            yield* refreshStatus(line.poNo);
          }
          return yield* findLine(id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const getGoodsReceipt = Effect.fn("PurchasingRepo.getGoodsReceipt")(function* (
        grnNo: number,
      ) {
        const [summary] = yield* sql`${receiptSelect} WHERE g.grn_no = ${grnNo}`.pipe(
          Effect.flatMap(decodeReceiptSummaries),
          Effect.orDie,
        );
        if (!summary) return yield* new NotFound({ entity: "GoodsReceipt", key: String(grnNo) });
        const lines = yield* sql`
          SELECT gl.id, gl.po_line_id AS "poLineId", l.line_no AS "lineNo",
                 l.part_id AS "partId", pt.part_no AS "partNo", l.description,
                 gl.quantity::float8 AS quantity, gl.damaged_qty::float8 AS "damagedQty",
                 gl.damage_note AS "damageNote", gl.mark_complete AS "markComplete",
                 coalesce((SELECT array_agg(pa.id ORDER BY pa.id) FROM pallets pa
                           WHERE pa.source_grn_line_id = gl.id), '{}') AS "palletIds"
          FROM goods_receipt_lines gl
          JOIN purchase_order_lines l ON l.id = gl.po_line_id
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE gl.grn_no = ${grnNo}
          ORDER BY l.line_no, gl.id
        `.pipe(Effect.flatMap(decodeReceiptLines), Effect.orDie);
        return new GoodsReceipt({
          grnNo: summary.grnNo,
          poNo: summary.poNo,
          supplierCode: summary.supplierCode,
          supplierName: summary.supplierName,
          supplierAdviceNo: summary.supplierAdviceNo,
          receivedOn: summary.receivedOn,
          createdAt: summary.createdAt,
          directToCustomer: summary.directToCustomer,
          cancelledAt: summary.cancelledAt,
          cancelledByName: summary.cancelledByName,
          cancelReason: summary.cancelReason,
          lines,
        });
      });

      const findGrnByKey = (key: string) =>
        sql`
          SELECT grn_no AS "grnNo", po_no AS "poNo" FROM goods_receipts
          WHERE idempotency_key = ${key}
        `.pipe(Effect.flatMap(decodeGrnKeys), Effect.orDie);

      /** The GRN an earlier request with the same key made, if any. */
      const replay = Effect.fn("PurchasingRepo.replay")(function* (
        key: string | undefined,
        poNo: number,
      ) {
        if (key === undefined) return undefined;
        const [existing] = yield* findGrnByKey(key);
        if (!existing) return undefined;
        if (existing.poNo !== poNo) {
          return yield* new ValidationFailed({
            message: `Idempotency key already used for a receipt on PO ${existing.poNo}`,
          });
        }
        return yield* getGoodsReceipt(existing.grnNo).pipe(Effect.orDie);
      });

      /**
       * A foreign-currency PO's stock is costed at its exchange rate, so one is never received
       * without a rate: costed one-for-one, US$10,000 of board would go into stock as $10,000
       * CAD. A US-dollar PO with no rate takes the latest Bank of Canada rate, at most a week
       * old, and keeps it; anything else is refused until the buyer enters the rate.
       */
      const settleExchangeRate = Effect.fn("PurchasingRepo.settleExchangeRate")(function* (
        poNo: number,
      ) {
        const [po] = yield* sql`
          SELECT currency_code AS "currencyCode", exchange_rate::float8 AS "exchangeRate"
          FROM purchase_orders WHERE po_no = ${poNo}
        `.pipe(Effect.flatMap(decodePoRates), Effect.orDie);
        if (!po || po.currencyCode === HOME_CURRENCY || po.exchangeRate !== null) return;
        const [daily] =
          po.currencyCode === "USD"
            ? yield* sql`
                SELECT rate::float8 AS rate FROM fx_rates
                WHERE rate_date >= current_date - 7
                ORDER BY rate_date DESC LIMIT 1
              `.pipe(Effect.flatMap(decodeRates), Effect.orDie)
            : [];
        if (!daily) {
          return yield* new InvalidState({
            entity: "PurchaseOrder",
            key: String(poNo),
            message: `PO ${poNo} is in ${po.currencyCode} and has no exchange rate: enter the rate on the PO before booking goods in, or the stock would be costed as if ${po.currencyCode} were ${HOME_CURRENCY}`,
          });
        }
        yield* sql`
          UPDATE purchase_orders SET exchange_rate = ${daily.rate}, updated_at = now()
          WHERE po_no = ${poNo}
        `.pipe(Effect.orDie);
      });

      const receiveInTransaction = Effect.fn("PurchasingRepo.receiveInTransaction")(function* (
        input: ReceiveGoodsInput,
      ) {
        yield* holdNumbers(sql, "grn");
        const earlier = yield* replay(input.idempotencyKey, input.poNo);
        if (earlier) return earlier;
        const header = yield* lockHeader(input.poNo);
        const direct = input.directToCustomer === true;
        if (direct && header.deliverTo !== "customer") {
          return yield* new ValidationFailed({
            message: `PO ${input.poNo} delivers to us, not to the customer: receive its goods into stock`,
          });
        }
        yield* settleExchangeRate(input.poNo);

        const ids = input.lines.map((l) => l.poLineId);
        if (new Set(ids).size !== ids.length) {
          return yield* new ValidationFailed({ message: "A PO line appears twice" });
        }
        if (input.receivedOn !== undefined && input.receivedOn > businessDate()) {
          return yield* new ValidationFailed({
            message: "Goods can't be received on a date still to come",
          });
        }
        yield* requireOpenDay(sql, input.receivedOn, "The receipt", {
          entity: "PurchaseOrder",
          key: String(input.poNo),
        });
        const receivedOn = input.receivedOn ?? businessDate();
        const locked = yield* lockLines(ids);
        const byId = new Map(locked.map((l) => [l.id, l]));
        for (const request of input.lines) {
          const line = byId.get(request.poLineId);
          if (!line) {
            return yield* new NotFound({
              entity: "PurchaseOrderLine",
              key: String(request.poLineId),
            });
          }
          if (line.poNo !== input.poNo) {
            return yield* new ValidationFailed({
              message: `Line ${line.id} is on PO ${line.poNo}, not ${input.poNo}`,
            });
          }
          if (line.status === "cancelled") {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(line.id),
              message: "The line is cancelled",
            });
          }
          // OrderlineBOX: "ITEM ALREADY COMPLETE - RECEIVE ARE YOU SURE?"
          if (line.status === "complete" && request.acceptCompleteLine !== true) {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(line.id),
              message: `Line ${line.lineNo} is already complete: confirm to receive against it anyway`,
            });
          }
          // What is still to come is the order's: part of a sheet on it, as some old POs have, may
          // be received.
          if (line.partKind !== null && line.jobOperationId === null) {
            yield* requireWhole(
              { kind: line.partKind, partNo: `Line ${line.lineNo}` },
              request.quantity,
              qty(line.quantity - line.receivedQty),
            );
          }
          const total = line.receivedQty + request.quantity;
          // Whole rolls are never refused; beyond the tolerance they need the same confirmation.
          if (
            refusesBeyondOverReceiptTolerance(line.priceBasis) &&
            isBeyondOverReceiptTolerance(line.quantity, total, line.tolerancePct)
          ) {
            const maxQuantity = maxReceivableQty(line.quantity, line.tolerancePct);
            return yield* new OverReceiptRefused({
              poLineId: line.id,
              lineNo: line.lineNo,
              ordered: line.quantity,
              alreadyReceived: line.receivedQty,
              receiving: request.quantity,
              maxQuantity,
              tolerancePct: line.tolerancePct,
              message:
                `Line ${line.lineNo}: ${qty(total)} in total is more than ` +
                `${line.tolerancePct}% over the ${line.quantity} ordered; at most ` +
                `${qty(Math.max(maxQuantity - line.receivedQty, 0))} more can be received`,
            });
          }
          if (isOverReceived(line.quantity, total) && request.acceptOverReceipt !== true) {
            return yield* new ValidationFailed({
              message:
                `Line ${line.lineNo}: ${request.quantity} is more than the ` +
                `${qty(Math.max(line.quantity - line.receivedQty, 0))} outstanding; ` +
                "confirm the over-receipt to book it",
            });
          }
          if (request.damagedQty !== undefined && request.damagedQty > request.quantity) {
            return yield* new ValidationFailed({
              message: `Line ${line.lineNo}: the damaged quantity is more than was received`,
            });
          }
          if (request.damageNote?.trim() && request.damagedQty === undefined) {
            return yield* new ValidationFailed({
              message: `Line ${line.lineNo}: give the damaged quantity with the damage note`,
            });
          }
          if (request.notAsOrdered !== undefined) {
            if (request.notAsOrdered.trim() === "") {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo}: say what came instead of what was ordered`,
              });
            }
            if (line.partKind !== "board" || direct) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo} is not board received into stock: only board can be set aside as not what was ordered`,
              });
            }
          }
          if (request.pallets !== undefined && direct) {
            return yield* new ValidationFailed({
              message: `Line ${line.lineNo} went straight to the customer: it takes no pallets`,
            });
          }
          if (request.locationCode !== undefined) {
            if (line.partId === null || line.partKind === "board" || direct) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo} goes to no stock location: only stock kept on pallets does`,
              });
            }
            yield* references.check("locationCode", "location", request.locationCode);
          }
          if (request.pallets !== undefined) {
            if (line.partId === null) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo} is not stocked and takes no pallets`,
              });
            }
            if (Math.abs(sum(request.pallets.map((p) => p.quantity)) - request.quantity) > 1e-6) {
              return yield* new ValidationFailed({
                message: `The pallets of line ${line.lineNo} must add up to ${request.quantity}`,
              });
            }
            // Stock is kept to two decimals: a finer figure would round on each pallet alone
            // and leave the pallets holding more or less than the receipt.
            if (request.pallets.some((p) => Math.abs(p.quantity - qty(p.quantity)) > 1e-9)) {
              return yield* new ValidationFailed({
                message: `The pallets of line ${line.lineNo} take at most 2 decimals`,
              });
            }
            // Board is received by the sheet: one total per receipt, no pallets or locations
            // (docs/departures.md, "Board is tracked by the sheet, by PO").
            if (
              line.partKind === "board" &&
              (request.pallets.length > 1 ||
                request.pallets.some((p) => p.locationCode !== undefined))
            ) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo} is board: receive it as one total of sheets, with no pallets or location`,
              });
            }
            yield* references.checkAll(
              request.pallets.flatMap((pallet) => [
                ["locationCode", "location", pallet.locationCode] as const,
                ["palletTypeCode", "pallet_type", pallet.palletTypeCode] as const,
              ]),
            );
          }
        }

        const grnNo = yield* sequences.next("grn");
        const inserted = yield* sql`
            INSERT INTO goods_receipts (grn_no, po_no, supplier_advice_no, received_on,
                                        idempotency_key, created_by, direct_to_customer)
            VALUES (${grnNo}, ${input.poNo}, ${input.supplierAdviceNo ?? ""},
                    ${receivedOn}::date,
                    ${input.idempotencyKey ?? null}, ${yield* actorId}, ${direct})
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING grn_no AS id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (inserted.length === 0) {
          // A concurrent request with the same key committed first: roll back, then replay.
          return yield* new IdempotentReplay({ key: input.idempotencyKey ?? "" });
        }

        const grnLines = yield* sql`
          INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity, mark_complete,
                                           damaged_qty, damage_note)
          SELECT ${grnNo}::int, x.po_line_id, x.quantity, x.mark_complete, x.damaged_qty,
                 x.damage_note
          FROM json_to_recordset(${JSON.stringify(
            input.lines.map((l, n) => ({
              n,
              po_line_id: l.poLineId,
              quantity: l.quantity,
              mark_complete: l.markComplete ?? false,
              damaged_qty: l.damagedQty ?? 0,
              damage_note: l.damageNote?.trim() ?? "",
            })),
          )}::json) AS x(n int, po_line_id int, quantity numeric, mark_complete boolean,
                         damaged_qty numeric, damage_note text)
          ORDER BY x.n
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        // Ids are handed out in the order of the lines.
        const grnLineIds = grnLines.map((l) => l.id).sort((a, b) => a - b);

        // The lines' pallets and totals are written together: at the end, and before a step that
        // passes a line on to its job or the tooling register, which reads them.
        let arrived: Array<ReceiveInput> = [];
        let totals: Array<{ id: number; quantity: number; complete: boolean }> = [];
        const writeArrived = Effect.gen(function* () {
          if (totals.length === 0) return;
          yield* ledger.receiveMany(arrived);
          yield* sql`
            UPDATE purchase_order_lines l
            SET received_qty = l.received_qty + x.quantity,
                status = CASE WHEN x.complete THEN 'complete' ELSE 'part_received' END,
                completed_at = CASE WHEN x.complete THEN coalesce(l.completed_at, now()) END
            FROM json_to_recordset(${JSON.stringify(totals)}::json)
              AS x(id int, quantity numeric, complete boolean)
            WHERE l.id = x.id
          `.pipe(Effect.orDie);
          arrived = [];
          totals = [];
        });

        const reference = `GRN ${grnNo} / PO ${input.poNo}`;
        for (const [index, request] of input.lines.entries()) {
          const line = byId.get(request.poLineId)!;
          const received = line.receivedQty + request.quantity;
          // A line received against after it was complete stays complete.
          const complete =
            line.status === "complete" ||
            request.markComplete === true ||
            received >= line.quantity;
          const damageNote = request.damageNote?.trim() ?? "";
          const grnLineId = grnLineIds[index]!;
          // Goods the supplier took straight to the customer were never here to put in stock.
          if (line.partId !== null && !direct) {
            const pallets: NonNullable<typeof request.pallets> =
              request.pallets ??
              receiptPallets(request.quantity, line.palletQty ?? 0).map((quantity) => ({
                quantity,
              }));
            const lotCost =
              line.lotValue === null
                ? null
                : ((lotShare(line, received, complete) -
                    lotShare(line, line.receivedQty, line.status === "complete")) *
                    line.lotValue) /
                  request.quantity;
            for (const pallet of pallets) {
              arrived.push({
                type: "goods_receipt",
                partId: line.partId,
                quantity: pallet.quantity,
                // Stock is costed in the home currency: a foreign PO's price at its rate.
                unitCost: roundUnitCost((lotCost ?? line.unitCost) * line.exchangeRate),
                locationCode: pallet.locationCode ?? request.locationCode,
                palletTypeCode: pallet.palletTypeCode ?? null,
                worksOrderNo: line.worksOrderNo,
                sourceGrnLineId: grnLineId,
                reference,
                movedOn: receivedOn,
                palletReference: `PO ${line.poNo}/${line.lineNo}`,
                // Board is traced by the PO on its load tag, and rolls by the PO they came on.
                poRef:
                  line.partKind === "board" || line.partKind === "roll" ? String(line.poNo) : null,
                notAsOrdered: request.notAsOrdered?.trim() ?? null,
              });
            }
          }
          totals.push({ id: line.id, quantity: request.quantity, complete });

          if (request.damagedQty !== undefined) {
            yield* raiseFollowUp({
              poLineId: line.id,
              grnLineId,
              reason: "damaged",
              quantity: request.damagedQty,
              note: damageNote,
            });
          }
          if (request.notAsOrdered !== undefined) {
            yield* raiseFollowUp({
              poLineId: line.id,
              grnLineId,
              reason: "wrong_goods",
              quantity: request.quantity,
              note: request.notAsOrdered.trim(),
            });
          }
          if (isOverReceived(line.quantity, received)) {
            // Only the part of this receipt above the ordered quantity.
            yield* raiseFollowUp({
              poLineId: line.id,
              grnLineId,
              reason: "over_received",
              quantity: received - Math.max(line.quantity, line.receivedQty),
              note:
                `${qty(received)} received against ${line.quantity} ordered` +
                (isBeyondOverReceiptTolerance(line.quantity, received, line.tolerancePct)
                  ? `, more than the ${line.tolerancePct}% tolerance (whole rolls)`
                  : ""),
            });
          }
          if (complete) {
            yield* flagIfShort({ ...line, receivedQty: received, grnLineId });
          }
          const damaged = request.damagedQty ?? 0;
          if (
            line.jobOperationId !== null ||
            line.poType === "back_to_back" ||
            line.poType === "tooling"
          ) {
            yield* writeArrived;
          }
          yield* passOnReturn(line, { good: request.quantity - damaged, damaged, complete });
          // A die or plates that arrived go in the tooling register and onto their items.
          if (line.poType === "tooling" && request.quantity > damaged) {
            yield* receiveToolingLine(sql, line.id, (yield* CurrentUser).id, request.tooling);
          }
        }
        yield* writeArrived;
        yield* refreshStatus(input.poNo);
        // Goods a supplier invoice billed ahead of their coming are no longer waited for.
        yield* syncBilledAhead(sql, ids);
        return yield* getGoodsReceipt(grnNo).pipe(Effect.orDie);
      });

      const receiveGoods = (input: ReceiveGoodsInput) =>
        receiveInTransaction(input).pipe(
          sql.withTransaction,
          Effect.catchTag("IdempotentReplay", (error) =>
            replay(input.idempotencyKey, input.poNo).pipe(
              Effect.flatMap((grn) => (grn ? Effect.succeed(grn) : Effect.die(error))),
            ),
          ),
          Effect.catchTag("SqlError", Effect.die),
          Effect.withSpan("PurchasingRepo.receiveGoods"),
        );

      /**
       * Splits a delivery note's lines by PO and books each PO's receipt in the one transaction.
       * Each PO's receipt takes the request's key with its PO number, so a retry replays them.
       */
      const receiveDeliveryInTransaction = Effect.fn("PurchasingRepo.receiveDelivery")(function* (
        input: ReceiveSupplierDeliveryInput,
      ) {
        const ids = input.lines.map((l) => l.poLineId);
        if (new Set(ids).size !== ids.length) {
          return yield* new ValidationFailed({ message: "A PO line appears twice" });
        }
        const owners = yield* sql`
          SELECT l.id, l.po_no AS "poNo", po.supplier_code AS "supplierCode"
          FROM purchase_order_lines l JOIN purchase_orders po ON po.po_no = l.po_no
          WHERE l.id IN ${sql.in(ids)}
        `.pipe(Effect.flatMap(decodeLinePos), Effect.orDie);
        const poOf = new Map(owners.map((o) => [o.id, o]));
        const byPo = new Map<number, Array<ReceiveGoodsInput["lines"][number]>>();
        for (const line of input.lines) {
          const owner = poOf.get(line.poLineId);
          if (!owner) {
            return yield* new NotFound({
              entity: "PurchaseOrderLine",
              key: String(line.poLineId),
            });
          }
          if (owner.supplierCode !== input.supplierCode) {
            return yield* new ValidationFailed({
              message: `PO ${owner.poNo} is from ${owner.supplierCode}, not ${input.supplierCode}`,
            });
          }
          byPo.set(owner.poNo, [...(byPo.get(owner.poNo) ?? []), line]);
        }
        const receipts: Array<GoodsReceipt> = [];
        for (const poNo of [...byPo.keys()].sort((a, b) => a - b)) {
          receipts.push(
            yield* receiveInTransaction({
              poNo,
              lines: byPo.get(poNo)!,
              ...(input.supplierAdviceNo === undefined
                ? {}
                : { supplierAdviceNo: input.supplierAdviceNo }),
              ...(input.receivedOn === undefined ? {} : { receivedOn: input.receivedOn }),
              ...(input.idempotencyKey === undefined
                ? {}
                : { idempotencyKey: `${input.idempotencyKey}/PO ${poNo}` }),
            }),
          );
        }
        return receipts;
      });

      const receiveSupplierDelivery = (input: ReceiveSupplierDeliveryInput) => {
        const once = receiveDeliveryInTransaction(input).pipe(sql.withTransaction);
        return once.pipe(
          // A concurrent retry committed first: this run rolled back, so replay its receipts.
          Effect.catchTag("IdempotentReplay", (error) =>
            once.pipe(Effect.catchTag("IdempotentReplay", () => Effect.die(error))),
          ),
          Effect.catchTag("SqlError", Effect.die),
          Effect.withSpan("PurchasingRepo.receiveSupplierDelivery"),
        );
      };

      const listGoodsReceipts = Effect.fn("PurchasingRepo.listGoodsReceipts")(function* (
        input: ListGoodsReceiptsInput,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.poNo ? [sql`g.po_no = ${input.poNo}`] : []),
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.partId
            ? [
                sql`EXISTS (SELECT 1 FROM goods_receipt_lines gl
                    JOIN purchase_order_lines l ON l.id = gl.po_line_id
                    WHERE gl.grn_no = g.grn_no AND l.part_id = ${input.partId})`,
              ]
            : []),
          ...(input.receivedFrom ? [sql`g.received_on >= ${input.receivedFrom}::date`] : []),
          ...(input.receivedTo ? [sql`g.received_on <= ${input.receivedTo}::date`] : []),
        ];
        return yield* sql`
          ${receiptSelect} WHERE ${sql.and(where)}
          ORDER BY g.received_on DESC, g.grn_no DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeReceiptSummaries), Effect.orDie);
      });

      const findFollowUp = (id: number) =>
        sql`${followUpSelect} WHERE f.id = ${id}`.pipe(
          Effect.flatMap(decodeFollowUps),
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(row)
              : Effect.fail(new NotFound({ entity: "PurchaseFollowUp", key: String(id) })),
          ),
        );

      const listPurchaseFollowUps = Effect.fn("PurchasingRepo.listPurchaseFollowUps")(function* (
        input: ListPurchaseFollowUpsInput,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.poNo ? [sql`l.po_no = ${input.poNo}`] : []),
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.openOnly ? [sql`f.cleared_at IS NULL`] : []),
        ];
        return yield* sql`
          ${followUpSelect} WHERE ${sql.and(where)}
          ${followUpOrder} LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeFollowUps), Effect.orDie);
      });

      const clearPurchaseFollowUp = Effect.fn("PurchasingRepo.clearPurchaseFollowUp")(
        function* (input: { readonly id: number; readonly note?: string }) {
          const cleared = yield* sql`
            UPDATE purchase_follow_ups
            SET cleared_at = now(), cleared_by = ${yield* actorId},
                clear_note = ${input.note?.trim() ?? ""}
            WHERE id = ${input.id} AND cleared_at IS NULL
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const followUp = yield* findFollowUp(input.id);
          if (cleared.length === 0) {
            return yield* new InvalidState({
              entity: "PurchaseFollowUp",
              key: String(input.id),
              message: "The follow-up has already been cleared",
            });
          }
          return followUp;
        },
      );

      const acceptReceivedBoard = Effect.fn("PurchasingRepo.acceptReceivedBoard")(
        function* (input: { readonly grnLineId: number; readonly note?: string }) {
          const key = String(input.grnLineId);
          const [line] = yield* sql`
            SELECT id FROM goods_receipt_lines WHERE id = ${input.grnLineId} FOR UPDATE
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (!line) return yield* new NotFound({ entity: "GoodsReceiptLine", key });
          const pallets = yield* sql`
            UPDATE pallets p SET not_as_ordered = NULL
            FROM pallets was
            WHERE was.id = p.id AND p.source_grn_line_id = ${input.grnLineId}
              AND p.not_as_ordered IS NOT NULL AND p.quantity > 0
            RETURNING p.id, p.quantity::float8 AS quantity, p.works_order_no AS "worksOrderNo",
                      was.not_as_ordered AS note
          `.pipe(Effect.flatMap(decodeSetAside), Effect.orDie);
          if (pallets.length === 0) {
            return yield* new InvalidState({
              entity: "GoodsReceiptLine",
              key,
              message: "These sheets are not set aside: somebody has accepted or returned them",
            });
          }
          const said = input.note?.trim();
          for (const pallet of pallets) {
            // In the stock audit, with who accepted them.
            yield* ledger
              .allocate(
                pallet.id,
                pallet.worksOrderNo,
                `Accepted, not as ordered: ${pallet.note}${said ? ` (${said})` : ""}`,
              )
              .pipe(Effect.catchTag("NotFound", Effect.die));
          }
          return {
            sheets: sum(pallets.map((p) => p.quantity)),
            worksOrderNo: pallets[0]!.worksOrderNo,
          };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const recordSent = Effect.fn("PurchasingRepo.recordSent")(
        function* (input: {
          readonly poNo: number;
          readonly method: PurchaseOrderSendMethod;
          readonly sentTo?: string;
          readonly note?: string;
          readonly attachmentIds?: ReadonlyArray<number>;
        }) {
          yield* lockHeader(input.poNo);
          const [status] = yield* sql`
            SELECT status AS id FROM purchase_orders WHERE po_no = ${input.poNo}
          `.pipe(Effect.flatMap(rowsOf(Schema.Struct({ id: Schema.String }))), Effect.orDie);
          if (status?.id === "cancelled") {
            return yield* new InvalidState({
              entity: "PurchaseOrder",
              key: String(input.poNo),
              message: `PO ${input.poNo} is cancelled: there is nothing to send`,
            });
          }
          // The files that go with it, as they are now: those named, or all, but old revisions.
          const named =
            input.attachmentIds === undefined ? sql`true` : sql.in("a.id", input.attachmentIds);
          yield* sql`
            INSERT INTO purchase_order_sends
              (po_no, method, sent_to, note, sent_by, digest, customer_delivery_address, files)
            VALUES (${input.poNo}, ${input.method}, ${input.sentTo?.trim() ?? ""},
                    ${input.note?.trim() ?? ""}, ${yield* actorId},
                    purchase_order_digest(${input.poNo}),
                    (SELECT ${sql.literal(PO_CUSTOMER_ADDRESS)} FROM purchase_orders po
                     WHERE po.po_no = ${input.poNo}),
                    coalesce((SELECT jsonb_agg(jsonb_build_object(
                                'fileName', a.file_name, 'drawing', a.drawing,
                                'revision', a.revision,
                                'lineNo', (SELECT sl.line_no FROM purchase_order_lines sl
                                           WHERE sl.id = a.po_line_id))
                                ORDER BY a.uploaded_at, a.id)
                              FROM attachments a
                              WHERE a.po_no = ${input.poNo} AND ${named}
                                AND ${sql.literal(drawingStatusSql("a"))} IS DISTINCT FROM 'old'),
                             '[]'::jsonb))
          `.pipe(Effect.orDie);
          // What the supplier has is what was printed: the order locks (OrderlineBOX).
          yield* sql`
            UPDATE purchase_orders SET printed_at = now(), printed_by = ${yield* actorId}
            WHERE po_no = ${input.poNo} AND printed_at IS NULL
          `.pipe(Effect.orDie);
          yield* keepSentItemCodes([input.poNo]);
          return yield* getPurchaseOrder(input.poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * Undoes a goods receipt booked by mistake. Everything it did is taken back in one
       * transaction: the pallets it made are emptied (a `goods_receipt` movement the other
       * way), its quantities come off the PO lines, which reopen unless another receipt closed
       * them, its supplier follow-ups are cleared, and outwork it booked comes off the job
       * step, which reopens. Refused while any of its stock has been used or moved, or when
       * the job it booked work onto is no longer open. One of goods delivered straight to the
       * customer, which the order desk may cancel too, needs a reason.
       */
      const cancelGoodsReceipt = Effect.fn("PurchasingRepo.cancelGoodsReceipt")(
        function* (input: { readonly grnNo: number; readonly reason?: string }) {
          const { grnNo } = input;
          const key = String(grnNo);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "GoodsReceipt", key, message }));
          const [grn] = yield* sql`
            SELECT grn_no AS "grnNo", po_no AS "poNo", cancelled_at IS NOT NULL AS cancelled,
                   direct_to_customer AS "directToCustomer"
            FROM goods_receipts WHERE grn_no = ${grnNo} FOR UPDATE
          `.pipe(Effect.flatMap(decodeGrnLocks), Effect.orDie);
          if (!grn) return yield* new NotFound({ entity: "GoodsReceipt", key });
          if (grn.cancelled) return yield* refuse(`GRN ${grnNo} is already cancelled`);
          if (grn.directToCustomer && !input.reason?.trim()) {
            return yield* new ValidationFailed({
              message: "Say why this receipt is being cancelled",
            });
          }
          yield* lockHeader(grn.poNo);
          // Returns and supplier invoices hang off its lines: they go first.
          const [hangers] = yield* sql`
            SELECT (SELECT min(r.id) FROM supplier_returns r
                    JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
                    WHERE gl.grn_no = ${grnNo} AND r.cancelled_at IS NULL) AS "returnId",
                   (SELECT min(pi.invoice_no) FROM purchase_invoices pi
                    JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
                    JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
                    WHERE gl.grn_no = ${grnNo}) AS "invoiceNo"
          `.pipe(
            Effect.flatMap(
              rowsOf(
                Schema.Struct({
                  returnId: Schema.NullOr(Schema.Int),
                  invoiceNo: Schema.NullOr(Schema.String),
                }),
              ),
            ),
            Effect.orDie,
          );
          if (hangers?.invoiceNo != null) {
            return yield* refuse(
              `GRN ${grnNo} is on supplier invoice ${hangers.invoiceNo}: take it off the invoice before cancelling the receipt`,
            );
          }
          if (hangers?.returnId != null) {
            return yield* refuse(
              `Goods from GRN ${grnNo} have been returned to the supplier (return ${hangers.returnId}): the receipt can only be cancelled if that return is, because it was recorded by mistake`,
            );
          }
          const grnLines = yield* sql`
            SELECT id, po_line_id AS "poLineId", quantity::float8 AS quantity,
                   damaged_qty::float8 AS "damagedQty"
            FROM goods_receipt_lines WHERE grn_no = ${grnNo} ORDER BY id
          `.pipe(Effect.flatMap(decodeGrnLines), Effect.orDie);
          const locked = new Map(
            (yield* lockLines(grnLines.map((l) => l.poLineId))).map((l) => [l.id, l]),
          );

          // Its stock must be exactly as it was received.
          const pallets = yield* sql`
            SELECT pa.id, pa.quantity::float8 AS quantity,
                   -- What was undone leaves it as it was: a cancelled return or BOL, and board
                   -- issued to a job and returned ("issuedTo" refuses any still out).
                   (SELECT count(*) FROM stock_movements m
                    WHERE m.pallet_id = pa.id
                      AND m.type NOT IN ('supplier_return', 'material_issue', 'material_return')
                      AND NOT ${sql.literal(BY_CANCELLED_BOL("m"))}) <> 1
                     AS touched,
                   (SELECT min(o.wo_no) FROM (
                      SELECT i.wo_no FROM material_issues i WHERE i.pallet_id = pa.id
                      GROUP BY i.wo_no HAVING sum(i.quantity) <> 0) o)
                     AS "issuedTo",
                   EXISTS (SELECT 1 FROM stock_movements m
                           WHERE m.pallet_id = pa.id AND m.type = 'despatch_issue'
                             AND NOT ${sql.literal(BY_CANCELLED_BOL("m"))}) AS despatched
            FROM pallets pa JOIN goods_receipt_lines gl ON gl.id = pa.source_grn_line_id
            WHERE gl.grn_no = ${grnNo}
            ORDER BY pa.id
            FOR UPDATE OF pa
          `.pipe(Effect.flatMap(decodeGrnPallets), Effect.orDie);
          for (const pallet of pallets) {
            if (pallet.issuedTo !== null) {
              return yield* refuse(
                `Pallet ${pallet.id} from GRN ${grnNo} has been issued to job ${pallet.issuedTo}: ` +
                  "return it to stock before cancelling the receipt",
              );
            }
            if (pallet.despatched) {
              return yield* refuse(
                `Pallet ${pallet.id} from GRN ${grnNo} has been shipped: cancel the shipment before cancelling the receipt`,
              );
            }
            if (pallet.touched) {
              return yield* refuse(
                `Pallet ${pallet.id} from GRN ${grnNo} has been moved, allocated or adjusted since it was received: put it back as received before cancelling the receipt`,
              );
            }
          }

          const reference = `GRN ${grnNo} cancelled / PO ${grn.poNo}`;
          for (const pallet of pallets) {
            if (pallet.quantity <= 0) continue;
            yield* ledger
              .take({
                type: "goods_receipt",
                palletId: pallet.id,
                quantity: pallet.quantity,
                reference,
              })
              .pipe(Effect.orDie);
          }

          for (const grnLine of grnLines) {
            const line = locked.get(grnLine.poLineId)!;
            const good = grnLine.quantity - grnLine.damagedQty;
            // Work the receipt booked onto a job comes back off it.
            if (line.jobOperationId !== null) {
              const closed = yield* takeBackWork(sql, {
                operationId: line.jobOperationId,
                goodQty: qty(good * line.stepQtyEach),
                scrapQty: qty(grnLine.damagedQty * line.stepQtyEach),
              });
              if (closed) {
                return yield* refuse(
                  `Job ${closed.woNo} is ${closed.status}: reopen the job before cancelling the receipt`,
                );
              }
            } else if (line.poType === "back_to_back" && line.worksOrderNo !== null) {
              const closed = yield* closedWholeItemJob(sql, line.worksOrderNo);
              if (closed) {
                return yield* refuse(
                  `Job ${closed.woNo} is ${closed.status}: reopen the job before cancelling the receipt`,
                );
              }
            }
            const received = qty(line.receivedQty - grnLine.quantity);
            const [closedByOther] = yield* sql`
              SELECT gl.id FROM goods_receipt_lines gl
              JOIN goods_receipts g ON g.grn_no = gl.grn_no
              WHERE gl.po_line_id = ${line.id} AND gl.mark_complete
                AND g.cancelled_at IS NULL AND g.grn_no <> ${grnNo}
              LIMIT 1
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            const complete = received >= line.quantity || closedByOther !== undefined;
            yield* sql`
              UPDATE purchase_order_lines
              SET received_qty = ${Math.max(received, 0)},
                  status = ${complete ? "complete" : received > 0 ? "part_received" : "open"},
                  completed_at = ${complete ? sql`coalesce(completed_at, now())` : null}
              WHERE id = ${line.id}
            `.pipe(Effect.orDie);
            yield* sql`
              UPDATE purchase_follow_ups
              SET cleared_at = now(), cleared_by = ${yield* actorId},
                  clear_note = ${`GRN ${grnNo} cancelled`}
              WHERE grn_line_id = ${grnLine.id} AND cleared_at IS NULL
            `.pipe(Effect.orDie);
          }

          yield* sql`
            UPDATE goods_receipts
            SET cancelled_at = now(), cancelled_by = ${yield* actorId},
                cancel_reason = ${input.reason?.trim() ?? ""}
            WHERE grn_no = ${grnNo}
          `.pipe(Effect.orDie);
          yield* refreshStatus(grn.poNo);
          yield* syncBilledAhead(
            sql,
            grnLines.map((l) => l.poLineId),
          );
          return yield* getGoodsReceipt(grnNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancelPurchaseOrder = Effect.fn("PurchasingRepo.cancelPurchaseOrder")(
        function* (poNo: number, goods?: "keep" | "cancel_receipts") {
          const key = String(poNo);
          const refuse = (message: string) =>
            new InvalidState({ entity: "PurchaseOrder", key, message });
          // Receipts first, as cancelling one locks it, then the order.
          const receipts = yield* sql`
            SELECT grn_no AS id FROM goods_receipts
            WHERE po_no = ${poNo} AND cancelled_at IS NULL ORDER BY grn_no FOR UPDATE
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          yield* lockHeader(poNo);
          const readLines = sql`
            SELECT id, line_no AS "lineNo", status, received_qty::float8 AS "receivedQty"
            FROM purchase_order_lines WHERE po_no = ${poNo} ORDER BY line_no FOR UPDATE
          `.pipe(Effect.flatMap(decodePoLineStates), Effect.orDie);
          let lines = yield* readLines;
          if (lines.length > 0 && lines.every((l) => l.status === "cancelled")) {
            return yield* refuse(`PO ${poNo} is already cancelled`);
          }
          const received = lines.filter((l) => l.receivedQty > 0).map((l) => l.lineNo);
          if (received.length > 0 && goods === undefined) {
            return yield* refuse(
              `Goods have been received on ${received.length === 1 ? "line" : "lines"} ` +
                `${received.join(", ")} of PO ${poNo} (GRN ${receipts.map((r) => r.id).join(", ")}): ` +
                "say whether to keep them or cancel their receipts too",
            );
          }
          if (received.length > 0 && goods === "cancel_receipts") {
            for (const receipt of receipts) {
              yield* cancelGoodsReceipt({
                grnNo: receipt.id,
                reason: `PO ${poNo} cancelled`,
              }).pipe(Effect.catchTag(["NotFound", "ValidationFailed"], Effect.die));
            }
            lines = yield* readLines;
          }
          // What came and is kept closes its line; everything else is cancelled.
          for (const line of lines) {
            if (line.status === "cancelled") continue;
            yield* (
              line.receivedQty > 0
                ? completePurchaseOrderLine(line.id, false)
                : cancelPurchaseOrderLine(line.id)
            ).pipe(Effect.catchTag("NotFound", Effect.die));
          }
          yield* sql`
            UPDATE purchase_follow_ups f
            SET cleared_at = now(), cleared_by = ${yield* actorId},
                clear_note = ${`PO ${poNo} cancelled`}
            FROM purchase_order_lines l
            WHERE l.id = f.po_line_id AND l.po_no = ${poNo} AND f.reason = 'short'
              AND f.cleared_at IS NULL
          `.pipe(Effect.orDie);
          if (lines.length === 0) {
            yield* sql`
              UPDATE purchase_orders SET status = 'cancelled', updated_at = now()
              WHERE po_no = ${poNo}
            `.pipe(Effect.orDie);
          }
          return yield* getPurchaseOrder(poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setSupplierOrderNo = Effect.fn("PurchasingRepo.setSupplierOrderNo")(function* (input: {
        readonly poNo: number;
        readonly supplierOrderNo: string;
      }) {
        const rows = yield* sql`
          UPDATE purchase_orders SET supplier_order_no = ${input.supplierOrderNo.trim()},
                                     updated_at = now()
          WHERE po_no = ${input.poNo}
          RETURNING po_no AS id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "PurchaseOrder", key: String(input.poNo) });
        }
        return yield* getPurchaseOrder(input.poNo).pipe(Effect.orDie);
      });

      const listToPrint = Effect.fn("PurchasingRepo.listToPrint")(function* (
        input: ListPurchaseOrdersToPrintInput,
      ) {
        const where =
          input.poNos !== undefined
            ? [sql`po.po_no IN ${sql.in(input.poNos.length > 0 ? input.poNos : [0])}`]
            : [
                ...(input.type ? [sql`po.type = ${input.type}`] : []),
                ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
                ...(input.orderedFrom ? [sql`po.order_date >= ${input.orderedFrom}::date`] : []),
                ...(input.orderedTo ? [sql`po.order_date <= ${input.orderedTo}::date`] : []),
                ...(input.unprintedOnly ? [sql`po.printed_at IS NULL`] : []),
                ...(input.boardKind
                  ? [
                      sql`po.type = 'board'`,
                      input.boardKind === "job"
                        ? sql.literal(BOARD_ORDER_IS_JOB)
                        : sql`NOT ${sql.literal(BOARD_ORDER_IS_JOB)}`,
                    ]
                  : []),
              ];
        const rows = yield* sql`
          SELECT po.po_no AS value FROM purchase_orders po
          WHERE ${sql.and([sql`po.status <> 'cancelled'`, ...where])}
          ORDER BY po.po_no LIMIT 100
        `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
        // One read for the whole batch, not one per order.
        return rows.length === 0
          ? []
          : yield* purchaseOrdersWhere(sql`po.po_no IN ${sql.in(rows.map((row) => row.value))}`);
      });

      const listBoardOrdersToPrint = Effect.fn("PurchasingRepo.listBoardOrdersToPrint")(
        function* (input: { readonly kind: BoardOrderKind; readonly printed?: boolean }) {
          const kind =
            input.kind === "job"
              ? sql.literal(BOARD_ORDER_IS_JOB)
              : sql`NOT ${sql.literal(BOARD_ORDER_IS_JOB)}`;
          const me = yield* actorId;
          const which = input.printed
            ? sql`po.type = 'board' AND po.status <> 'cancelled' AND po.printed_at IS NOT NULL`
            : sql.literal(BOARD_ORDER_TO_PRINT);
          return yield* sql`
            SELECT po.po_no AS "poNo", ${input.kind}::text AS kind,
                   po.supplier_code AS "supplierCode", s.name AS "supplierName",
                   po.order_date::text AS "orderDate",
                   (SELECT u.name FROM auth_user u WHERE u.id = po.created_by) AS "createdByName",
                   coalesce(po.created_by = ${me}, false) AS mine,
                   l.line_count AS "lineCount", l.sheets, l.msf,
                   l.due_on::text AS "dueOn", l.job_nos AS "jobNos",
                   po.printed_at AS "printedAt",
                   (SELECT u.name FROM auth_user u WHERE u.id = po.printed_by) AS "printedByName"
            FROM purchase_orders po
            JOIN suppliers s ON s.code = po.supplier_code
            CROSS JOIN LATERAL (
              SELECT count(*)::int AS line_count,
                     coalesce(sum(pl.quantity) FILTER (WHERE pl.price_basis = 'per_msf'), 0)::float8
                       AS sheets,
                     round(coalesce(sum(pl.quantity * pl.sheet_ft2 / 1000)
                                      FILTER (WHERE pl.price_basis = 'per_msf'), 0), 3)::float8
                       AS msf,
                     min(pl.due_on) AS due_on,
                     coalesce(array_agg(DISTINCT pl.works_order_no ORDER BY pl.works_order_no)
                                FILTER (WHERE pl.works_order_no IS NOT NULL), '{}') AS job_nos
              FROM purchase_order_lines pl
              WHERE pl.po_no = po.po_no AND pl.status <> 'cancelled'
            ) l
            WHERE ${which} AND ${kind}
            ${input.printed ? sql`ORDER BY po.printed_at DESC, po.po_no DESC` : sql`ORDER BY po.po_no`}
            LIMIT ${input.printed ? RECENTLY_PRINTED_BOARD_ORDERS : 500}
          `.pipe(Effect.flatMap(decodeBoardOrdersToPrint), Effect.orDie);
        },
      );

      const markPrinted = Effect.fn("PurchasingRepo.markPrinted")(
        function* (poNos: ReadonlyArray<number>) {
          const found = yield* sql`
            SELECT po_no AS value FROM purchase_orders WHERE po_no IN ${sql.in(poNos)}
            ORDER BY po_no FOR UPDATE
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          const missing = poNos.find((no) => !found.some((row) => row.value === no));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "PurchaseOrder", key: String(missing) });
          }
          const marked = yield* sql`
            UPDATE purchase_orders SET printed_at = now(), printed_by = ${yield* actorId}
            WHERE po_no IN ${sql.in(poNos)} AND printed_at IS NULL AND status <> 'cancelled'
            RETURNING po_no AS value
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          yield* keepSentItemCodes(marked.map((row) => row.value));
          return marked.length;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const unlock = Effect.fn("PurchasingRepo.unlock")(
        function* (poNo: number) {
          const header = yield* lockHeader(poNo);
          if (header.printedAt === null) {
            return yield* new InvalidState({
              entity: "PurchaseOrder",
              key: String(poNo),
              message: `PO ${poNo} is not printed, so it is not locked`,
            });
          }
          yield* sql`
            UPDATE purchase_orders
            SET printed_at = NULL, printed_by = NULL, unlocked_at = now(),
                unlocked_by = ${yield* actorId}, updated_at = now()
            WHERE po_no = ${poNo}
          `.pipe(Effect.orDie);
          return yield* getPurchaseOrder(poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancelLines = Effect.fn("PurchasingRepo.cancelLines")(
        function* (ids: ReadonlyArray<number>) {
          const unique = [...new Set(ids)];
          const lines = yield* lockLines(unique);
          const missing = unique.find((id) => !lines.some((line) => line.id === id));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "PurchaseOrderLine", key: String(missing) });
          }
          const received = lines.find((line) => line.receivedQty > 0);
          if (received) {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(received.id),
              message: `PO ${received.poNo} line ${received.lineNo}: ${received.receivedQty} has been received; complete the line instead`,
            });
          }
          const toCancel = lines.filter((line) => line.status !== "cancelled");
          for (const line of toCancel) yield* cancelPurchaseOrderLine(line.id);
          return toCancel.length;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const addCallOffLine = Effect.fn("PurchasingRepo.addCallOffLine")(
        function* (input: {
          readonly poNo: number;
          readonly supplierCode: string;
          readonly line: PurchaseOrderLineToRaise;
        }) {
          const header = yield* lockHeader(input.poNo);
          const refuse = (message: string) =>
            new InvalidState({ entity: "PurchaseOrder", key: String(input.poNo), message });
          if (header.supplierCode !== input.supplierCode) {
            return yield* refuse(`PO ${input.poNo} is from ${header.supplierCode}`);
          }
          if (header.type !== "sundry" || header.category !== "out_work") {
            return yield* refuse(`PO ${input.poNo} is not an outwork order`);
          }
          if (header.status === "cancelled") {
            return yield* refuse(`PO ${input.poNo} is cancelled`);
          }
          const resolved = yield* resolveLine(
            "sundry",
            header.supplierCode,
            null,
            input.line,
            yield* orderAddedTo(header, input.line),
          );
          const [next] = yield* sql`
            SELECT coalesce(max(line_no), 0) + 1 AS value
            FROM purchase_order_lines WHERE po_no = ${input.poNo}
          `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
          yield* insertLine(input.poNo, next!.value, resolved.row);
          yield* refreshStatus(input.poNo);
          return yield* getPurchaseOrder(input.poNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        // Only stocked-product lines are checked for their spec's latest version.
        Effect.catchTag(["SqlError", "NotLatestSpecVersion"], Effect.die),
      );

      return PurchasingRepo.of({
        setPurchaseOrderCharges,
        listToPrint,
        listBoardOrdersToPrint,
        markPrinted,
        unlock,
        cancelLines,
        addCallOffLine,
        listPurchaseOrders,
        sentToOldAddress,
        pagePurchaseOrders,
        listPurchaseOrderLines,
        getBookLine,
        setLineAcknowledged,
        setLineExpectedValue,
        getPurchaseOrder,
        createPurchaseOrder,
        updatePurchaseOrder,
        addPurchaseOrderLine,
        updatePurchaseOrderLine,
        completePurchaseOrderLine,
        cancelPurchaseOrderLine,
        cancelPurchaseOrder,
        setSupplierOrderNo,
        recordSent,
        cancelGoodsReceipt,
        receiveGoods,
        receiveSupplierDelivery,
        listGoodsReceipts,
        getGoodsReceipt,
        listPurchaseFollowUps,
        clearPurchaseFollowUp,
        acceptReceivedBoard,
      });
    }),
  ).pipe(
    Layer.provide([
      QuotingSetupRepo.layer.pipe(Layer.provide(QuoteEngines.layer)),
      InvoiceStore.layer,
    ]),
  );
}
