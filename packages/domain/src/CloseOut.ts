import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  atMost,
  Code,
  InsufficientStock,
  InvalidState,
  NonNegative,
  NonNegativeInt,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { palletsFor } from "./PalletCharge.ts";
import { JobBoardLayout } from "./Production.ts";

/**
 * Close-out checks (docs/departures.md, "Close-out checks"). Booking a job's finished goods to
 * stock is the last chance to catch a mistake before it becomes wrong stock, a short shipment
 * or a wrong invoice, so the booking that finishes a job is checked against the board that went
 * into it, the order, the item's packing and a last-off check. Each check only warns: whoever
 * books says why and goes on, and the reason stays with the receipt.
 *
 * In the office, Reconcile job puts planned against actual (board, number up, sheets, good,
 * scrap, pallets) and, on save, makes the moves that put stock and the job's cost right in one
 * step: board issued or returned, a board switch returned and issued as a substitute, the
 * finished goods' count corrected, scrap booked.
 */

/** How far good and scrap may be from what the board gives before anyone is asked why. */
export const DEFAULT_YIELD_TOLERANCE_PCT = 5;
export const MAX_YIELD_TOLERANCE_PCT = 50;
export const YieldTolerancePct = Schema.Number.check(
  Schema.isBetween({ minimum: 0, maximum: MAX_YIELD_TOLERANCE_PCT }),
);

/** Initials of whoever checked the last box off the machine. */
export const LastOffInitials = Schema.String.check(Schema.isMaxLength(10));

/** A board issued to a job, net of returns and of leftovers moved to trim. */
export class CheckBoard extends Schema.Class<CheckBoard>("CheckBoard")({
  partId: RowId,
  partNo: Schema.String,
  /** The sheet, sixteenths; null when its part does not say. */
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  /** The job's own board: the item's (or its board decision's) sheet or mill grade. */
  own: Schema.Boolean,
  /** Sheets issued, net of returns and of the sheets its leftover trim was cut from. */
  sheets: Schema.Number,
  /** Blanks the job gets out of one sheet of it; null when that can't be worked out. */
  numberUp: Schema.NullOr(Schema.Number),
}) {}

/** What a job's close-out checks read: its board, order, packing and what has been booked. */
export class JobCheckFacts extends Schema.Class<JobCheckFacts>("JobCheckFacts")({
  woNo: Schema.Int,
  /** Setup > Company: good and scrap may be this far from what the board gives, percent. */
  tolerancePct: Schema.Number,
  jobQty: Schema.Number,
  /** The order line's quantity; null for a stock job and a sample's. */
  orderQty: Schema.NullOr(Schema.Number),
  /** How far over or under the order it may ship, percent: 0 for an exact-quantity line. */
  overUnderPct: Schema.Number,
  /** Not one over the order: an exact-quantity line, or the job's notes say so (`saysNoOverruns`). */
  noOverruns: Schema.optionalKey(Schema.Boolean),
  /** The job makes a sample, which never goes into stock. */
  sample: Schema.Boolean,
  /** No other job has made this item before: its last-off wants a photo. */
  newItem: Schema.Boolean,
  /** A picture is in the job's Documents. */
  photoOnFile: Schema.Boolean,
  /** The item names a board (`WorksOrder.needsBoard`). */
  needsBoard: Schema.Boolean,
  /** The job's own stock sheet, when it has one (not for board bought for it). */
  plannedBoardPartId: Schema.NullOr(RowId),
  /** The mill grade bought for the job, when its item names one: any sheet of it is its own. */
  plannedMaterialId: Schema.NullOr(RowId),
  /** What the job sheet plans it on: the sheet's size and grade, or the mill grade. */
  plannedBoardText: Schema.NullOr(Schema.String),
  /** Sheets the job needs (no overage); null when it needs no board. */
  plannedSheets: Schema.NullOr(Schema.Number),
  /** Blanks out of a sheet of its own board. */
  plannedNumberUp: Schema.Number,
  /** How the blanks lie on board, to work out another sheet's number up; null without board. */
  layout: Schema.NullOr(JobBoardLayout),
  /** Pieces of the blank a box takes (2 for a two-piece box). */
  piecesPerBox: Schema.Number,
  /** Board and its sheets issued, net of returns and of leftovers moved to trim. */
  boards: Schema.Array(CheckBoard),
  /** Good off the last machine. */
  madeQty: Schema.Number,
  /** Scrap booked on every step. */
  scrapQty: Schema.Number,
  /** In stock from the job, net of reversals and amendments. */
  bookedToStockQty: Schema.Number,
  /** Pallets its receipts made. */
  palletsBooked: NonNegativeInt,
  /** The job's last step is done: nothing more is coming off the machine. */
  lastStepDone: Schema.Boolean,
  /** How many go on a pallet, from the item; 0 when it does not say. */
  palletQty: NonNegativeInt,
  /** How many to a bundle when the item is bundled; 0 when it isn't. */
  bundleQty: NonNegativeInt,
  /** Initials on the job's last-off check so far; empty when nobody has checked it. */
  lastOffInitials: Schema.String,
  /** Nothing is booked on the job's last step: reconciling it then asks who ran it. */
  lastStepUnbooked: Schema.Boolean,
}) {}

export const CheckKind = Schema.Literals([
  "yield",
  "short",
  "over",
  "pallets",
  "last_off",
  "photo",
  "switch",
]);
export type CheckKind = typeof CheckKind.Type;

export interface CheckWarning {
  readonly kind: CheckKind;
  readonly message: string;
}

const EPS = 1e-6;
const count = (n: number) => Math.round(n).toLocaleString("en-CA", { maximumFractionDigits: 0 });
const decimals = (n: number) =>
  Number.isInteger(n) ? count(n) : n.toLocaleString("en-CA", { maximumFractionDigits: 2 });

/**
 * What `boards` should give in boxes: each board's sheets times its number up, over the pieces a
 * box takes. Null when the job needs no board or takes sheets this can't count (a second
 * component, an inner sleeve), or a board's number up is not known.
 */
export const boxesFromBoard = (
  facts: Pick<JobCheckFacts, "needsBoard" | "piecesPerBox" | "layout">,
  boards: ReadonlyArray<Pick<CheckBoard, "sheets" | "numberUp">>,
): number | null => {
  if (!facts.needsBoard || facts.layout === null || facts.layout.otherSheets > 0) return null;
  const used = boards.filter((b) => b.sheets > EPS);
  if (used.length === 0) return null;
  let blanks = 0;
  for (const board of used) {
    if (board.numberUp === null) return null;
    blanks += board.sheets * board.numberUp;
  }
  return Math.floor(blanks / Math.max(facts.piecesPerBox, 1) + EPS);
};

/**
 * Good and scrap against what the board should give, when they differ by more than the
 * tolerance: "120 sheets × 2 up = 240 expected, booking 180 + 10 scrap: 50 unaccounted for."
 */
export const yieldWarning = (input: {
  readonly expected: number | null;
  readonly good: number;
  readonly scrap: number;
  readonly tolerancePct: number;
  /** What the board was, to say how `expected` comes about; "board issued" when several. */
  readonly sheets?: { readonly sheets: number; readonly numberUp: number; readonly pieces: number };
  readonly verb?: string;
}): CheckWarning | null => {
  const { expected, good, scrap, tolerancePct } = input;
  if (expected === null || expected <= 0) return null;
  const unaccounted = expected - good - scrap;
  if ((Math.abs(unaccounted) / expected) * 100 <= tolerancePct + EPS) return null;
  const source = input.sheets
    ? `${count(input.sheets.sheets)} sheets × ${decimals(input.sheets.numberUp)} up${
        input.sheets.pieces > 1 ? ` ÷ ${decimals(input.sheets.pieces)} pieces a box` : ""
      } = ${count(expected)} expected`
    : `The board issued should give ${count(expected)}`;
  const verb = input.verb ?? "booking";
  const gap =
    unaccounted > 0
      ? `${count(unaccounted)} unaccounted for`
      : `${count(-unaccounted)} more than the board gives`;
  return {
    kind: "yield",
    message: `${source}, ${verb} ${count(good)} + ${count(scrap)} scrap: ${gap}.`,
  };
};

/** The board in `facts.boards` as `yieldWarning` describes it: only when there is one. */
const oneBoard = (facts: JobCheckFacts, boards: ReadonlyArray<CheckBoard>) => {
  const used = boards.filter((b) => b.sheets > EPS);
  const [only] = used;
  return used.length === 1 && only && only.numberUp !== null
    ? { sheets: only.sheets, numberUp: only.numberUp, pieces: facts.piecesPerBox }
    : undefined;
};

/**
 * A job's notes or special requirements say not to make more than ordered, in the ways the
 * office writes it: "NO OVERRUNS", "no over-runs", "no unders or overs", "do not overrun",
 * "exact qty only".
 */
export const saysNoOverruns = (text: string): boolean =>
  /\bno\s+(?:under(?:[\s-]?runs?|s)?\s*(?:\/|,|&|and|or)\s*)?over(?:[\s-]?runs?|s|ages?)\b/i.test(
    text,
  ) ||
  /\b(?:do\s+not|don['’]?t|never|cannot|can['’]?t)\s+over[\s-]?run\b/i.test(text) ||
  /\bexact\s+(?:qty|quantity|quantities)\b/i.test(text);

/** Good in stock against the order and its over/under allowance. Null with no order. */
export const orderWarnings = (
  facts: Pick<JobCheckFacts, "orderQty" | "overUnderPct" | "noOverruns" | "sample">,
  total: number,
  final: boolean,
): ReadonlyArray<CheckWarning> => {
  if (facts.orderQty === null || facts.sample || facts.orderQty <= 0) return [];
  const pct = facts.overUnderPct;
  const allowance = pct > 0 ? ` (${decimals(pct)}% allowed)` : "";
  const most = facts.noOverruns ? facts.orderQty : facts.orderQty * (1 + pct / 100);
  const least = facts.orderQty * (1 - pct / 100);
  if (total > most + EPS) {
    return [
      {
        kind: "over",
        message: `${count(total)} in stock is over the ${count(facts.orderQty)} ordered${
          facts.noOverruns ? ", and this job is not to go over" : allowance
        }.`,
      },
    ];
  }
  if (final && total < least - EPS) {
    return [
      {
        kind: "short",
        message: `${count(total)} in stock is short of the ${count(facts.orderQty)} ordered${allowance}: it will ship short or need a rerun.`,
      },
    ];
  }
  return [];
};

/**
 * Pallets against the item's packing: no pallet over its pallet quantity, every pallet but the
 * last whole bundles, and, on the job's last booking, the pallet count its quantity makes.
 */
export const palletWarnings = (
  facts: Pick<JobCheckFacts, "palletQty" | "bundleQty">,
  pallets: ReadonlyArray<number>,
  final = true,
): ReadonlyArray<CheckWarning> => {
  if (facts.palletQty <= 0 || pallets.length === 0) return [];
  const total = pallets.reduce((sum, q) => sum + q, 0);
  const expected = palletsFor(total, facts.palletQty) ?? 0;
  const problems: Array<string> = [];
  if (final && pallets.length !== expected) {
    problems.push(
      `${pallets.length} ${pallets.length === 1 ? "pallet" : "pallets"}, where the item's ${count(facts.palletQty)} a pallet makes ${expected}`,
    );
  }
  const over = pallets.filter((q) => q > facts.palletQty + EPS).length;
  if (over > 0) {
    problems.push(
      `${over} ${over === 1 ? "pallet holds" : "pallets hold"} more than the item's ${count(facts.palletQty)}`,
    );
  }
  if (facts.bundleQty > 0) {
    // Every pallet but the last is whole bundles.
    const odd = pallets.slice(0, -1).filter((q) => Math.abs(q % facts.bundleQty) > EPS).length;
    if (odd > 0) {
      problems.push(
        `${odd} ${odd === 1 ? "pallet is" : "pallets are"} not whole bundles of ${count(facts.bundleQty)}`,
      );
    }
  }
  return problems.length === 0
    ? []
    : [{ kind: "pallets", message: `Packing: ${problems.join("; ")}.` }];
};

/** The last-off check and, for a sample or a new item, its photo. */
export const lastOffWarnings = (
  facts: Pick<JobCheckFacts, "sample" | "newItem" | "photoOnFile">,
  initials: string,
): ReadonlyArray<CheckWarning> => {
  const warnings: Array<CheckWarning> = [];
  if (initials.trim() === "") {
    warnings.push({
      kind: "last_off",
      message: "The last-off hasn't been checked (print, scores, glue, bundle count).",
    });
  }
  if ((facts.sample || facts.newItem) && !facts.photoOnFile) {
    warnings.push({
      kind: "photo",
      message: `No photo of the last-off: ${facts.sample ? "a sample job" : "a new item"} keeps one in the job's Documents.`,
    });
  }
  return warnings;
};

/** A booking to stock as the checks read it. */
export interface StockBookingCheck {
  readonly quantity: number;
  /** What goes on each pallet. */
  readonly pallets: ReadonlyArray<number>;
  /** The booking finishes the job: nothing more is coming off the machine. */
  readonly final: boolean;
  readonly lastOffInitials: string;
}

/**
 * The warnings for a booking to stock, on the floor tablet and in the office alike. Every
 * booking is checked against the order's over-allowance and what a pallet of the item holds;
 * the one that finishes the job also against what its board should give, the order's
 * under-allowance, the pallet count, and the last-off check. The server works them out again and refuses the booking without a reason
 * when there are any.
 */
export const stockBookingWarnings = (
  facts: JobCheckFacts,
  booking: StockBookingCheck,
): ReadonlyArray<CheckWarning> => {
  const total = facts.bookedToStockQty + booking.quantity;
  const warnings: Array<CheckWarning> = [];
  if (booking.final) {
    const expected = boxesFromBoard(facts, facts.boards);
    const sheets = oneBoard(facts, facts.boards);
    const yieldCheck = yieldWarning({
      expected,
      good: total,
      scrap: facts.scrapQty,
      tolerancePct: facts.tolerancePct,
      ...(sheets ? { sheets } : {}),
    });
    if (yieldCheck) warnings.push(yieldCheck);
  }
  warnings.push(...orderWarnings(facts, total, booking.final));
  warnings.push(...palletWarnings(facts, booking.pallets, booking.final));
  if (booking.final) warnings.push(...lastOffWarnings(facts, booking.lastOffInitials));
  return warnings;
};

/** A reconciliation as the checks read it: what was really used and made. */
export interface CloseOutCheck {
  /** The board really run; null when the job needs none. */
  readonly boardPartId: number | null;
  /** That board is not the job's own. */
  readonly switched: boolean;
  readonly sheets: number;
  readonly numberUp: number | null;
  readonly goodQty: number;
  readonly scrapQty: number;
  readonly pallets: number;
  readonly lastOffInitials: string;
}

/** What the reconciliation works out: the yield of the board really used and what's missing. */
export const closeOutFigures = (facts: JobCheckFacts, input: CloseOutCheck) => {
  const expected =
    input.boardPartId === null
      ? null
      : boxesFromBoard(facts, [{ sheets: input.sheets, numberUp: input.numberUp }]);
  const unaccounted = expected === null ? null : expected - input.goodQty - input.scrapQty;
  const variancePct =
    expected === null || unaccounted === null || expected <= 0
      ? null
      : Math.round((Math.abs(unaccounted) / expected) * 10_000) / 100;
  return { expected, unaccounted, variancePct };
};

/**
 * The warnings a reconciliation must give a reason for: a variance over the tolerance, a board
 * switch, the good against the order, pallets against the item's packing, and the last-off.
 */
export const closeOutWarnings = (
  facts: JobCheckFacts,
  input: CloseOutCheck,
): ReadonlyArray<CheckWarning> => {
  const warnings: Array<CheckWarning> = [];
  const { expected } = closeOutFigures(facts, input);
  const yieldCheck = yieldWarning({
    expected,
    good: input.goodQty,
    scrap: input.scrapQty,
    tolerancePct: facts.tolerancePct,
    verb: "with",
    ...(input.numberUp !== null
      ? { sheets: { sheets: input.sheets, numberUp: input.numberUp, pieces: facts.piecesPerBox } }
      : {}),
  });
  if (yieldCheck) warnings.push(yieldCheck);
  if (input.switched) {
    warnings.push({
      kind: "switch",
      message: "The board run is not the job's own: it is issued as a substitute.",
    });
  }
  warnings.push(...orderWarnings(facts, input.goodQty, true));
  const planned = palletsFor(input.goodQty, facts.palletQty);
  if (planned !== null && input.pallets !== planned) {
    warnings.push({
      kind: "pallets",
      message: `Packing: ${input.pallets} ${input.pallets === 1 ? "pallet" : "pallets"}, where the item's ${count(facts.palletQty)} a pallet makes ${planned}.`,
    });
  }
  warnings.push(...lastOffWarnings(facts, input.lastOffInitials));
  return warnings;
};

/** A job reconciled: planned, booked before, and what was really used and made. */
export class JobCloseOut extends Schema.Class<JobCloseOut>("JobCloseOut")({
  id: RowId,
  woNo: Schema.Int,
  plannedBoardPartNo: Schema.NullOr(Schema.String),
  actualBoardPartNo: Schema.NullOr(Schema.String),
  boardSwitched: Schema.Boolean,
  plannedNumberUp: Schema.NullOr(Schema.Number),
  actualNumberUp: Schema.NullOr(Schema.Number),
  plannedSheets: Schema.NullOr(Schema.Number),
  /** Board issued, net of returns and of leftovers moved to trim, before the reconciliation. */
  issuedSheets: Schema.Number,
  actualSheets: Schema.Number,
  plannedGood: Schema.Number,
  /** In stock (made, for a sample) before the reconciliation. */
  bookedGood: Schema.Number,
  actualGood: Schema.Number,
  bookedScrap: Schema.Number,
  actualScrap: Schema.Number,
  plannedPallets: Schema.NullOr(Schema.Int),
  bookedPallets: Schema.Int,
  actualPallets: Schema.Int,
  expectedGood: Schema.NullOr(Schema.Number),
  unaccounted: Schema.NullOr(Schema.Number),
  variancePct: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  lastOffInitials: Schema.String,
  /** The warnings someone gave the reason for. */
  warnings: Schema.Array(Schema.String),
  reason: Schema.String,
  createdBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** Leftovers of a job moved to trim as it is reconciled. */
export const CloseOutTrimInput = Schema.Struct({
  materialId: RowId,
  width16ths: PositiveInt.check(atMost("sixteenths")),
  length16ths: PositiveInt.check(atMost("sixteenths")),
  quantity: PositiveInt.check(atMost("quantity")),
  fromSheets: Schema.optionalKey(Positive.check(atMost("quantity"))),
  poRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(40))),
  acceptBelowCutOff: Schema.optionalKey(Schema.Boolean),
});
export type CloseOutTrimInput = typeof CloseOutTrimInput.Type;

export const CloseOutJobInput = Schema.Struct({
  woNo: PositiveInt,
  /** The board really run (a board part); null when the job needs none. */
  boardPartId: Schema.NullOr(RowId),
  /** Sheets of it really used. */
  sheets: NonNegative.check(atMost("quantity")),
  /** Blanks out of a sheet of it, when it differs from what its size works out. */
  numberUp: Schema.optionalKey(Positive.check(atMost("few"))),
  /** Good boxes really made: in stock, or made for a sample. */
  goodQty: NonNegative.check(atMost("quantity")),
  /** Scrap and damaged, all steps. */
  scrapQty: NonNegative.check(atMost("quantity")),
  /** Pallets really made up. */
  pallets: NonNegativeInt.check(atMost("pallets")),
  lastOffInitials: Schema.optionalKey(LastOffInitials),
  /**
   * Who ran the job's last step (an `operator` code): needed when good or scrap is booked on
   * a step nothing was booked on yet, as when the floor booked on paper.
   */
  operatorCode: Schema.optionalKey(Code),
  /** Why, when there are warnings (`closeOutWarnings`). Kept on the job's History. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /**
   * Leftover sheets moved to trim (`moveToTrim`, at $0): not returned, so the job keeps their
   * cost. `fromSheets` (default `quantity`) is how many of the board run they were cut from;
   * they come off what would otherwise go back to stock.
   */
  toTrim: Schema.optionalKey(CloseOutTrimInput),
  /** The job ran (all or partly) on uncounted rack trim from this PO (null = unknown). */
  rackTrim: Schema.optionalKey(
    Schema.Struct({ poRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(40))) }),
  ),
});
export type CloseOutJobInput = typeof CloseOutJobInput.Type;

export class CloseOutRpcs extends RpcGroup.make(
  /** What a job's close-out checks read (`stockBookingWarnings`, `closeOutWarnings`). */
  Rpc.make("jobCheckFacts", {
    payload: { woNo: PositiveInt },
    success: JobCheckFacts,
    error: NotFound,
  }),
  /** A job's reconciliations, newest first. */
  Rpc.make("listJobCloseOuts", {
    payload: { woNo: PositiveInt },
    success: Schema.Array(JobCloseOut),
  }),
  /**
   * Reconcile a job, planned against actual, in one transaction: board issued beyond what was,
   * or returned; a board switch returns what was issued and issues the board run as a
   * substitute; scrap and (for a sample) good booked on its last step; the finished goods'
   * count corrected on its receipts, or booked when none were. Refused, with nothing changed,
   * when a move can't be made (not enough board in stock, stock already shipped) or there are
   * warnings with no reason.
   */
  Rpc.make("closeOutJob", {
    payload: CloseOutJobInput,
    success: JobCloseOut,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      InsufficientStock,
      UnknownReference,
    ]),
  }),
).middleware(Authentication) {}
