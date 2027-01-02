import type { quoteChargeKinds } from "../literals.ts";
import type { SpecPartition } from "../PartitionPieces.ts";
import type { BoardSpec, QuoteTypeId, QuotingMachine, QuotingSettingsValue } from "../Quote.ts";
import type { SpecHandHoles } from "../Spec.ts";
import type { BoardPricer } from "./board.ts";
import type { SetupFigures } from "./copied-rates.ts";
import type { PalletFacts } from "./pallet.ts";
import type { PrintInk } from "./types/boxes/print.ts";
import type { QuoteZoneFreight } from "./zone-freight.ts";

/**
 * The quoting engine's interfaces (docs/quoting.md). Every quote type is a pure
 * `QuoteEngine`: no I/O, no Effect, no DOM. The web app runs it on every keystroke for the
 * live price table; the server runs it again on save, so the stored results are always the
 * engine's, against the price books and rates in the database.
 *
 * Units: inches for sizes (shown in decimals, to the sixteenth), sq ft and MSF (1000 sq ft) for
 * board, CAD for money unless a field says otherwise, percentages as numbers (32.5 = 32.5%).
 */

/** How a bottom-table cell is shown. 'pct' values are percents (32.5), 'money4' is a price or cost each, 3 dp. */
export type CellFormat = "money" | "money4" | "int" | "pct" | "num" | "text";

/** A row of the price-by-volume table, in the order the estimator reads it. */
export interface CalcRow {
  /** Looked up in each column's `values`. */
  readonly key: string;
  readonly label: string;
  readonly fmt: CellFormat;
  /** Bold (subtotals, the selling price). */
  readonly strong?: boolean;
  /** Section heading this row starts, e.g. "Material", "Labour", "Price". */
  readonly section?: string;
  readonly hint?: string;
}

/** A sheet to buy from the board supplier for one column's quantity. */
export interface OrderSheet {
  readonly key: string;
  readonly label: string;
  /** Inches, the size ordered. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Pieces per sheet. */
  readonly up: number;
  /** Pieces of this sheet in one finished unit (partition: long/short pieces; kit: per kit). */
  readonly piecesPerUnit: number;
  readonly oversPct: number;
  readonly sheetsNet: number;
  /** With overs. */
  readonly sheets: number;
  readonly msf: number;
  readonly boardLabel: string;
  /** Used area ÷ ordered area, when known. */
  readonly yieldPct: number | null;
  /** Corrugator scores across the sheet, e.g. "3.9375 – 8 – 3.9375" (order only, never on the quote). */
  readonly scores?: string;
}

/** A roll of board to order by weight for a won quote (chipboard partitions). */
export interface RollOrder {
  readonly key: string;
  readonly label: string;
  readonly grade: string;
  /** Inches. */
  readonly rollW: number;
  readonly sheetL: number;
  /** Sheets cut off the roll, with overs. */
  readonly sheets: number;
  readonly linFt: number;
  readonly msf: number;
  /** Basis weight the pounds are worked out at (the partition rates' `chipRoll.lbPerMSF`). */
  readonly lbPerMsf: number;
  readonly lbs: number;
  readonly tons: number;
  /** $ per ton, CAD. */
  readonly perTon: number;
}

/** One price column (a quantity break, or a total-sq-ft bracket). */
export interface CalcColumn {
  readonly key: string;
  /** e.g. "1,000" or "20,000 sq ft". */
  readonly label: string;
  /** Finished units this column prices. */
  readonly qty: number;
  readonly sqft: number | null;
  readonly msf: number | null;
  /** Full cost per unit, CAD. */
  readonly costPerPc: number;
  /** Selling price per unit, CAD, from the engine's margin. */
  readonly pricePerPc: number;
  /** pricePerPc × qty (plus any per-order charges the engine adds). */
  readonly total: number;
  /** Real margin: (price − cost) ÷ price × 100. */
  readonly marginPct: number;
  /**
   * The gross profit % `pricePerPc` was worked out at: the break's own (`BaseInputs.gpByCol`)
   * or the quote's. The real margin differs from it by whatever the engine adds to the price
   * afterwards (a printing add-on, banding, a discount, a minimum) and by rounding.
   */
  readonly gpPct: number;
  readonly labourHrs: number;
  /** Row key → value for the bottom table. */
  readonly values: Readonly<Record<string, number | string | null>>;
  readonly orderSheets: ReadonlyArray<OrderSheet>;
  /**
   * Why the column's board has no price: no price book prices it and no $/MSF (or $/sheet)
   * is typed. Its cost then leaves the board out, so its price must not go to a customer:
   * the server refuses to send, win or convert a quote, or cost an item, at an unpriced
   * break. Absent when the board is priced.
   */
  readonly unpriced?: string;
}

/** "Add 1,150: the board drops to the next tier and the price to $0.912". */
export interface NearBreak {
  /** Column this suggestion is for. */
  readonly columnKey: string;
  /** The quantity to offer. */
  readonly qty: number;
  readonly pricePerPc: number;
  readonly note: string;
}

/** A one-time charge billed as its own line (plates, cutting die, custom sheet set-up). */
export interface OneTimeCharge {
  readonly key: string;
  readonly label: string;
  /** CAD. */
  readonly amount: number;
  readonly kind: (typeof quoteChargeKinds)[number];
  /**
   * The amount is still to be confirmed: the copy prints that in place of a price, `amount` is
   * 0, and converting makes no charge of it unless someone enters the amount.
   */
  readonly toConfirm?: true;
  /** Whose the tooling is, or how sure the amount is, when the quote says (`one-time.ts`). */
  readonly status?: ToolingStatus;
  /**
   * Only an order at one of these quantities needs it (a die used at some breaks only); left out
   * when every break does.
   */
  readonly quantities?: ReadonlyArray<number>;
  /** The order that paid for it, on one already paid. */
  readonly paidOnOrder?: number;
}

/**
 * What the quote says about a plate, die or tooling beside its amount. "Pending" is `toConfirm`.
 * `on_file`, `paid` (with an earlier order of the item, `paid-tooling.ts`) and `customer` are never
 * charged; `shared` charges the amount typed, the customer's
 * share of it.
 */
export type ToolingStatus = "estimated" | "on_file" | "paid" | "customer" | "shared" | "one_time";

/** A cheaper or different way to make it, priced per column (pads: stock vs custom sheet). */
export interface Alternative {
  readonly key: string;
  readonly label: string;
  /** Column key → price per unit with the alternative. */
  readonly pricePerPc: Readonly<Record<string, number>>;
  /** Patch to apply to the inputs to switch to it. */
  readonly patch: Readonly<Record<string, unknown>>;
}

export interface CalcResult {
  readonly columns: ReadonlyArray<CalcColumn>;
  readonly rows: ReadonlyArray<CalcRow>;
  /** Facts beside the table: blank size, sq ft per box, board picked, $/MSF, ... */
  readonly summary: ReadonlyArray<{ readonly label: string; readonly value: string }>;
  readonly warnings: ReadonlyArray<string>;
  readonly nearBreaks: ReadonlyArray<NearBreak>;
  readonly oneTime: ReadonlyArray<OneTimeCharge>;
  readonly alternatives: ReadonlyArray<Alternative>;
  /** How the job ships: pallet pattern, quantity per pallet, truck (box and partition quotes). */
  readonly pallet?: PalletFacts;
  /** Pieces per pallet somebody typed, on the types that lay out no pallet (`perPalletOfResult`). */
  readonly piecesPerPallet?: number;
  /** The same job at a second price, when the quote gives one (a partition assembled or not). */
  readonly otherPrice?: OtherPrice;
  /** Numbers a sheet somebody typed above what the layout holds (`over-layout.ts`). */
  readonly overLayout?: ReadonlyArray<OverLayout>;
}

/** A number a sheet typed above what the layout can hold. */
export interface OverLayout {
  /** The box it was typed in: a sheet line's key, or "die", "small". */
  readonly key: string;
  /** What is counted: "whole partitions", "pads". */
  readonly what: string;
  readonly typed: number;
  /** The most the sheet holds; 0 when none fit. */
  readonly fits: number;
  /** The die cutting process it is on, counted from 0; left out for the quote's own. */
  readonly process?: number;
  /** The quantities made that way; left out when every one is. */
  readonly quantities?: ReadonlyArray<number>;
}

/** A second price for each break, printed beside its own. */
export interface OtherPrice {
  /** What it is for: "Shipped unassembled". */
  readonly label: string;
  /** What the quote's own price is for: "Assembled". */
  readonly ownLabel: string;
  /** Quantity → what it adds to the break's price (below 0 when it is cheaper). */
  readonly addByQty: Readonly<Record<string, number>>;
}

/** What the quote is, in words: the list, the customer's copy and the spec use it. */
export interface QuoteDescription {
  /** e.g. "RSC 12 × 10 × 8 ID". */
  readonly title: string;
  /** Inches; null when the type has no box size. */
  readonly dims: { readonly length: number; readonly width: number; readonly depth: number } | null;
  readonly dimsAre: "ID" | "OD" | null;
  /** Customer-facing spec lines: board, print, style details. */
  readonly lines: ReadonlyArray<string>;
  readonly boardLabel: string | null;
  /**
   * Colours it prints, 0 when plain; left out when the type has no print. What the customer's
   * copy prints in its Printed column when the quote's copy leaves it blank, so the column and
   * the lines above always agree.
   */
  readonly colours?: number;
  /** Which colours, when the quote says; printed by name beside the count. */
  readonly inks?: ReadonlyArray<PrintInk>;
  /**
   * How it is joined ("Glued", "Stitched", "Taped"), when the quote's machines or steps say. What
   * the customer's copy prints in its Join column when the quote's copy leaves it blank.
   */
  readonly join?: string;
}

/** A machine step of the job, in process order. `machineKey` is a key of the engine's rate table. */
export interface SpecRouteDraft {
  readonly machineKey: string;
  readonly label: string;
  readonly setupMinutes: number;
  /** Units (sheets or pieces, see `basis`) per hour. */
  readonly runPerHour: number;
  readonly basis: "sheets" | "pieces";
  readonly operators: number;
  /** RL One machine code, when the rate row links one. */
  readonly machineCode: string | null;
  /** The outside process a supplier does the step with (Setup > Codes); in-house without one. */
  readonly outsideProcessCode?: string;
  /** A laminated box's step that makes the inner sleeve (default: the outer). */
  readonly piece?: "outer" | "inner";
  /** What somebody typed the step is, where its machine does not say it. */
  readonly words?: string;
}

/** What converting a quote writes to the spec and the job. */
export interface SpecDraft {
  /** Free-text style for the spec description, e.g. "RSC", "Pad", "Partition 4 × 6". */
  readonly style: string;
  readonly description: string;
  /** Box size, inches (0 when not a box). */
  readonly lengthIn: number;
  readonly widthIn: number;
  readonly depthIn: number;
  /** Blank, inches. */
  readonly blankWidthIn: number;
  readonly blankLengthIn: number;
  /**
   * The blank's size was set by hand on the quote (a box quote's Change sheet size), so the
   * item keeps it as typed (its blank Manual) and its scores are not made to add up to it.
   */
  readonly blankManual?: boolean;
  readonly numberUp: number;
  /**
   * How the `numberUp` blanks sit on the ordered sheet: `across` its width (the deckle) by
   * `along` its length (the chop). `turned` when the blank's length runs across the sheet
   * (pads and die cut may turn; a slotted blank keeps its width across). Left out when the
   * engine does not lay the sheet out; the convert then works it out from the sizes.
   */
  readonly layout?: { readonly across: number; readonly along: number; readonly turned: boolean };
  /**
   * The sheet ordered for the job, inches (rl-erp `toJob` materials): a stock size cut with
   * trim, or a custom size ordered to fit (no trim, or a sheet set by hand). Left out when
   * the engine orders no sheet for the spec's blank.
   */
  readonly orderedSheet?: {
    readonly widthIn: number;
    readonly lengthIn: number;
    readonly custom: boolean;
  };
  /**
   * The die: its finished size (every piece it cuts, edge to edge) and the trim round it on the
   * ordered sheet. Left out when the quote does not say.
   */
  readonly dieSize?: SpecDieSize;
  /** The glue tab the joint is made on, inches (slotted boxes and sleeves). */
  readonly glueFlapIn?: number;
  readonly dieCut: boolean;
  readonly printed: boolean;
  readonly colours: number;
  /** Which colours, when the quote says: the item's print colours. */
  readonly inks?: ReadonlyArray<PrintInk>;
  readonly board: BoardSpec | null;
  /**
   * The board the customer sends in (`board` is then null: there is none to buy). The job still
   * runs in its flute.
   */
  readonly suppliedBoard?: BoardSpec;
  readonly boardLabel: string | null;
  readonly route: ReadonlyArray<SpecRouteDraft>;
  readonly sheets: ReadonlyArray<OrderSheet>;
  /**
   * Chipboard partitions: the rolls the sheets come off, bought by weight (rl-erp round 22).
   * Purchasing's `rollNeeds` and `raiseRollPurchaseOrder` turn them into a roll PO.
   */
  readonly rolls?: ReadonlyArray<RollOrder>;
  /** Job ticket lines: blank to order and scores, slotter panels, layout, assembly notes. */
  readonly jobNotes: ReadonlyArray<string>;
  /**
   * What the floor does that neither the route nor the packing shows ("Count and band"): printed
   * on the job sheet, where `jobNotes` are for the office.
   */
  readonly floorNotes?: ReadonlyArray<string>;
  /**
   * Scores for the spec, inches, each part in order: corrugator scores across the blank
   * width and slotter panels along its length. Only for blanks laid out from allowances.
   */
  readonly scores?: {
    readonly mill: ReadonlyArray<number>;
    readonly cross: ReadonlyArray<number>;
    /** Set by hand on the quote (a box quote's score editor), so the item keeps them as typed. */
    readonly manual?: boolean;
    /** Cross score lines scored from the other side, each counted from 1 (set by hand only). */
    readonly reverse?: ReadonlyArray<number>;
  };
  /**
   * A laminated box: an inner sleeve glued to the outer, cut to the outer's blank and cross
   * scores unless it has a size of its own (`innerSize`).
   */
  readonly innerSleeve?: boolean;
  /**
   * The inner sleeve's own size, inches: its blank (height across the flutes × length) and the
   * panels along it, glue tab first (none for a sleeve cut to a typed blank). Omitted when the
   * sleeve is the outer's size, so it is cut to the outer's blank and scores.
   */
  readonly innerSize?: {
    readonly blankWidthIn: number;
    readonly blankLengthIn: number;
    readonly crossIn: ReadonlyArray<number>;
  };
  /** Inner sleeves glued in one box, when more than one (a box joined from two sheets). */
  readonly innerPieces?: number;
  /**
   * What the quote says about the joint and how the box is closed, where it says anything:
   * flat work (pads, sheets, partitions, die-cut blanks) has no joint; a glued or stitched box
   * is closed that way. Omitted when the quote does not say.
   */
  readonly joint?: "internal" | "external" | "both" | "none";
  readonly closure?: "none" | "stitch" | "glue";
  /** Pieces per pallet, when the quote holds it (box freight). */
  readonly palletQty?: number;
  /** Pieces in a bundle, when the quote bundles them (box freight): the spec is bundled. */
  readonly bundleQty?: number;
  /**
   * The roll stock the job is sheeted from, as the quote names it ("40pt chipboard"), when it
   * is cut from rolls rather than bought as board (`board` is then null): conversion matches
   * it to a roll grade (Setup > Roll grades) and puts that grade on the item, so its jobs count
   * in roll demand.
   */
  readonly rollGrade?: string;
  /** The number of the cutting die the quote names, existing or new. */
  readonly dieRef?: string;
  /** Hand holes, when the quote prices them (a box quote's hand holes extra). */
  readonly handHoles?: SpecHandHoles;
  readonly printMethod?: "flexo";
  /**
   * A stock sheet the quote cuts the job from (any box quote, a laminated box's outer, a
   * custom quote's board line, partitions laid out on one), inches: conversion prefers a stock board part of this size.
   */
  readonly stockSheet?: { readonly w: number; readonly l: number };
  /**
   * A laminated box's inner sleeve: the board the quote priced it on. Conversion sets it as
   * the spec's inner board, so the job sheet prints it.
   */
  readonly innerBoard?: {
    readonly board: BoardSpec;
    readonly boardLabel: string;
    /** The stock sheet the sleeve is cut from, when the quote chose one. */
    readonly stockSheet?: { readonly w: number; readonly l: number };
  };
  /**
   * A product made of pieces that each need their own blank (a partition's long and short
   * pieces, a custom quote's board lines), or of several of one piece: conversion makes one item
   * per piece and the product a kit of them (docs/quoting.md, "Pieces"). `route` is the finished
   * unit's own steps (assembly); each piece carries the steps that cut it.
   */
  readonly kit?: {
    readonly pieces: ReadonlyArray<SpecPieceDraft>;
    readonly route: ReadonlyArray<SpecRouteDraft>;
    /** The finished unit itself is die cut (laminated layers, cut after laminating). */
    readonly dieCut?: true;
  };
  /**
   * Work a supplier does and parts bought in that the price includes (`price-extras.ts`): the
   * floor has to see to them, so they go in the job notes. Outside work is a step as well.
   */
  readonly outsideWork?: ReadonlyArray<{
    /** "extra": a Custom or Kitted quote's, which do not say whether it is work or a part. */
    readonly kind: PriceExtra["kind"] | "extra";
    readonly label: string;
    /** Outside work that is a step of the route: conversion adds the step. */
    readonly step?: QuotedOutsideWork;
  }>;
  /**
   * Pieces of the blank one unit takes, when the quote says (a partition's long pieces);
   * left out for one. The item's own count, not its style's.
   */
  readonly piecesPerUnit?: number;
  /**
   * A second blank cut from sheets of its own, on the same board (a partition's short pieces
   * when its pieces are cut separately, Trello card 121): the item's component 2.
   */
  readonly second?: {
    readonly blankWidthIn: number;
    readonly blankLengthIn: number;
    readonly numberUp: number;
    readonly layout?: { readonly across: number; readonly along: number; readonly turned: boolean };
    readonly orderedSheet?: {
      readonly widthIn: number;
      readonly lengthIn: number;
      readonly custom: boolean;
    };
    readonly piecesPerUnit: number;
  };
  /** A partition's pieces and how they are cut, for the item page and job sheet (card 121). */
  readonly partition?: SpecPartition;
}

/** A die's finished size and the trim round it (`dieWidth16ths`, `trimDeckle16ths` on the item). */
export interface SpecDieSize {
  readonly widthIn: number;
  readonly lengthIn: number;
  readonly trimWidthIn: number;
  readonly trimLengthIn: number;
}

/** One piece of a product made of several, as its own item (`SpecDraft.kit`). */
export interface SpecPieceDraft {
  /** Stable within the quote: "long", "short", "line0". */
  readonly key: string;
  /** "Long pieces", "Insert". */
  readonly label: string;
  readonly description: string;
  /** Pieces in one finished unit. */
  readonly perUnit: number;
  /** The piece, inches. */
  readonly blankWidthIn: number;
  readonly blankLengthIn: number;
  readonly numberUp: number;
  readonly layout?: { readonly across: number; readonly along: number; readonly turned: boolean };
  readonly orderedSheet?: {
    readonly widthIn: number;
    readonly lengthIn: number;
    readonly custom: boolean;
  };
  /**
   * The die: its finished size (every piece it cuts, edge to edge) and the trim round it on the
   * ordered sheet, inches, both sides together. Left out when the quote does not say.
   */
  readonly dieSize?: SpecDieSize;
  readonly stockSheet?: { readonly w: number; readonly l: number };
  readonly dieCut: boolean;
  /** Hand holes cut in the piece itself. */
  readonly handHoles?: SpecHandHoles;
  /** What is printed on the piece: how many colours and which. Left out for a plain piece. */
  readonly print?: { readonly colours: number; readonly inks?: ReadonlyArray<PrintInk> };
  readonly board: BoardSpec | null;
  readonly boardLabel: string | null;
  readonly route: ReadonlyArray<SpecRouteDraft>;
  readonly jobNotes: ReadonlyArray<string>;
  /** Notes for its job sheet, as `SpecDraft.floorNotes`. */
  readonly floorNotes?: ReadonlyArray<string>;
}

/** Everything an engine reads besides its inputs. Built by `makeQuotingContext`. */
export interface QuotingContext {
  readonly settings: QuotingSettingsValue;
  /** The saved rate table for a rates key (raw JSON) or undefined; engines merge it over their defaults. */
  readonly savedRates: (ratesKey: string) => unknown;
  readonly board: BoardPricer;
  /** "YYYY-MM-DD". */
  readonly today: string;
  /**
   * The same context at other exchange rates (a quote's own, `withQuoteRates`), its board
   * priced again at the buying rate. Contexts built by hand may leave it out.
   */
  readonly withRates?: (rates: {
    readonly fxUSDCAD: number;
    readonly usdSell: number;
  }) => QuotingContext;
  /** The same context for one customer's quotes, when a preferred supplier is theirs alone. */
  readonly forCustomer?: (customerCode: string | null) => QuotingContext;
  /** Setup's active machines, for a Custom quote's operations (`custom-centres.ts`). */
  readonly machines?: ReadonlyArray<QuotingMachine>;
}

/** How a quote's price columns are chosen. Every engine's inputs carry it as `columns`. */
export interface ColumnsInput {
  readonly mode: "qty" | "sqft";
  /** Quantities (qty mode) or total sq ft brackets (sqft mode). */
  readonly values: ReadonlyArray<number>;
  /** sqft mode only: an extra small-run column at a custom quantity. */
  readonly small?: { readonly show: boolean; readonly qty: number };
}

/** The fields every quote type's inputs have. */
export interface BaseInputs {
  readonly columns: ColumnsInput;
  /**
   * Gross profit % chosen for single price breaks, by column key (`CalcColumn.key`). A break
   * not listed takes the quote's own gross profit (`CalcColumn.gpPct` is the one used).
   */
  readonly gpByCol?: Readonly<Record<string, number>>;
  /**
   * Plates, dies and tooling the type has no field of its own for (`one-time.ts`), billed
   * once. Left out when there are none, so an older quote reads back as it was saved.
   */
  readonly oneTimeCharges?: ReadonlyArray<OneTimeInput>;
  /**
   * The item's first order, which paid for the tooling whose status is "paid"
   * (`paid-tooling.ts`). Set when an ordered item is requoted or copied; left out on any other.
   */
  readonly toolingPaidOn?: number;
  /**
   * The quotes (their ids) whose items' orders were counted as paying for it. One counted is not
   * counted again, so tooling set back to New stays New.
   */
  readonly toolingPaidFrom?: ReadonlyArray<number>;
  /**
   * The order that stopped paying for tooling this quote had as already paid (it was cancelled, or
   * no longer carries the charge), so it is billed here again.
   */
  readonly toolingBilledAgain?: { readonly orderNo: number; readonly cancelled: boolean };
  /**
   * Pieces per pallet typed on a quote type that works out no pallet of its own
   * (`pallet-quantity.ts`). Left out when none is typed.
   */
  readonly piecesPerPallet?: number;
  /** The colours a partition or sheet is printed in (`job-print.ts`); left out when plain. */
  readonly jobPrint?: JobPrint;
  /**
   * The Boxes rates' extras ticked on a type whose own calculation has no field for them, by key
   * ("handholes", "band"; `rate-extras.ts`). Left out when none is ticked.
   */
  readonly rateExtras?: ReadonlyArray<string>;
  /** Outside work and bought-in parts in the unit price (`price-extras.ts`); left out when none. */
  readonly priceExtras?: ReadonlyArray<PriceExtra>;
  /**
   * What Setup said when these inputs copied their rates from it (`copied-rates.ts`), so a
   * figure somebody typed can be told from one that was copied. Left out on types that copy none
   * and on quotes saved before it was kept.
   */
  readonly setupFigures?: SetupFigures;
  /**
   * $ an hour the price is to earn, in place of a margin (`hourly.ts`). Left out when the price
   * is worked out from the gross profit.
   */
  readonly targetHourly?: number;
  /**
   * The freight zone picked from the rate card, with its rates (`zone-freight.ts`): what the
   * delivered price is worked out from. Left out when none is picked.
   */
  readonly zoneFreight?: QuoteZoneFreight;
}

/** A cost from outside in a quote's unit price: work a supplier does, or a part bought in. */
export interface PriceExtra {
  readonly kind: "outside" | "bought_in";
  /** What it is: "Coating at the supplier's", "Plastic handle". */
  readonly label: string;
  /** In `currency`, per piece or per order. */
  readonly cost: number;
  /**
   * A supplier's price at each quantity, smallest first, in place of `cost` (the first of them): a
   * break takes the price of the largest quantity it reaches. Left out for one cost at every break.
   */
  readonly costs?: ReadonlyArray<{ readonly quantity: number; readonly cost: number }>;
  readonly per: "piece" | "order";
  /** True: priced at a gross profit, `gpPct` or the break's; false: passed on at cost. */
  readonly markup: boolean;
  /** Who it comes from, when the quote says. */
  readonly supplier?: string;
  /** US$ costs are converted at the quote's buying rate; left out for CAD. */
  readonly currency?: "USD";
  /** Its own gross profit %; left out for the break's. */
  readonly gpPct?: number;
  /** Shipping it in, per order, in `currency`. */
  readonly shipping?: number;
  /** The customer's copy names it; left out, only staff see it. */
  readonly printed?: true;
  /**
   * Outside work's process (Setup > Codes, Outside processes), "" for no step of its own; left
   * out, it is read from the label (`outsideProcessOf`).
   */
  readonly process?: string;
}

/**
 * What outside work was quoted at, kept on the item (`spec_versions.outside_work`): the job's
 * step and its purchase order start from it.
 */
export interface QuotedOutsideWork {
  readonly process: string;
  /** What it is, as the quote named it. */
  readonly label: string;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  readonly per: PriceExtra["per"];
  readonly cost: number;
  readonly costs?: PriceExtra["costs"];
  /** Per order, 0 for none. */
  readonly shipping: number;
}

/** What a job with no print prices of its own is printed in (`job-print.ts`). */
export interface JobPrint {
  /** A row per colour, "" for one not named yet. Never empty: a plain job has no print. */
  readonly inks: ReadonlyArray<PrintInk>;
}

/** A plate, die or tooling charge typed on a quote. */
export interface OneTimeInput {
  /** What it is: "Cutting die", "Printing plates". */
  readonly label: string;
  /** CAD. */
  readonly amount: number;
  readonly toConfirm?: true;
  readonly status?: ToolingStatus;
}

export interface QuoteEngine<I extends BaseInputs = BaseInputs> {
  readonly id: QuoteTypeId;
  readonly title: string;
  /** One line under the title in the new-quote picker. */
  readonly sub: string;
  /** Picker heading: "Boxes", "Die cut", "Partitions & sheets", "Laminated & kitted", "Other". */
  readonly group: string;
  readonly order: number;
  /** Rate table this type reads and the Quoting rates screen edits. Several types can share one. */
  readonly ratesKey: string;
  /** Column modes offered; the first is the default. */
  readonly columnModes: ReadonlyArray<"qty" | "sqft">;
  /** What a unit is called: "boxes", "pads", "partitions", "kits". */
  readonly unit: string;
  /** A believable starting quote. */
  defaults(ctx: QuotingContext): I;
  /** Tolerant read of stored or typed inputs: anything missing or invalid takes its default. */
  normalize(raw: unknown, ctx: QuotingContext): I;
  /**
   * The inputs with the figures they copied from Setup brought up to today's, but for those
   * somebody typed (`copied-rates.ts`). Only on types that copy any.
   */
  atTodaysRates?(inputs: I, ctx: QuotingContext): I;
  /**
   * The same job at the quote's second price (`CalcResult.otherPrice`): a partition shipped the
   * other way. Only on types that give one.
   */
  otherWay?(inputs: I): I;
  calc(inputs: I, ctx: QuotingContext): CalcResult;
  describe(inputs: I, ctx: QuotingContext): QuoteDescription;
  toSpec(inputs: I, column: CalcColumn, ctx: QuotingContext): SpecDraft;
  /** The rate table's defaults (placeholders until the owner's numbers are entered). */
  defaultRates(): unknown;
  /** The rate table in use: saved values merged over the defaults. */
  rates(ctx: QuotingContext): unknown;
}
