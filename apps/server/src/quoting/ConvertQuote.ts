import {
  ATTACHMENT_FILE_TYPES,
  BoardCombination,
  type BoardSpec,
  businessDate,
  ConversionBoard,
  type ConversionBoardChoice,
  ConversionInnerBoard,
  ConversionPiece,
  type ConversionPricedBy,
  type ConvertQuoteInput,
  ConvertQuoteResult,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  itemNumber,
  type NeedsConfirming,
  type NotFound,
  QuoteConversionPreview,
  QuoteNoteBlock,
  type QuoteTypeId,
  type RebuildKeep,
  rebuiltDesign,
  type SpecChargeInput,
  type SpecComponentInput,
  type SpecDesignPatch,
  type SpecQtyBreakInput,
  type SpecRouteOpInput,
  sameCombination,
  sameQuantity,
  type UnknownReference,
  ValidationFailed,
  withKeptSteps,
} from "@rl-one/domain";
import {
  boardMakeText,
  type CalcColumn,
  type CalcResult,
  CUSTOMER_BOARD_TEXT,
  chargedTooling,
  closureOfJoin,
  combinationOfMake,
  convertedDescription,
  costingInputsOf,
  customRates,
  DEFAULT_BOARD_FLUTE,
  freightEach,
  inchesText,
  inkName,
  intText,
  isOldBlank,
  isSheetTooSmall,
  itemColours,
  jobPrintText,
  MAX_PRINT_COLOURS,
  missingQuoteSize,
  oneTimeForQty,
  overLayoutDoubt,
  palletTypeOfSize,
  parseStockGrade,
  type QuoteRun,
  type QuotingContext,
  quotedPriceFor,
  r2,
  r4,
  rebuildTypeOf,
  repeatedMachines,
  roundUnitPrice,
  type SpecDraft,
  type SpecPieceDraft,
  type SpecRouteDraft,
  savedAtMinimum,
  saysPalletSize,
  sheetText,
  stockBoardMatches,
  stockBoardQuery,
  storedOtherPrice,
  typedSteps,
  unpricedBoardMessage,
  unpricedBreaks,
  unroutedNote,
  unroutedTimes,
  withoutMoney,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KitRepo } from "../kits/KitRepo.ts";
import { BoardDecisions } from "../purchasing/BoardDecisions.ts";
import { BoardPurchasing } from "../purchasing/BoardPurchasing.ts";
import { workingDaysAfter } from "../reference/LeadTimesRepo.ts";
import {
  amountIn,
  isForeign,
  orderCurrency,
  piecePriceIn,
  saleCurrencyFor,
} from "../sales/currency.ts";
import { customerIncreasesSince } from "../sales/lastOrder.ts";
import { toUnitPrice } from "../sales/OrderPricing.ts";
import { SalesOrderRepo } from "../sales/SalesOrderRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { askFirst } from "../shared/AskFirst.ts";
import { fewerTrips } from "../shared/fewerTrips.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { SpecRepo, type SpecWithoutHistory } from "../specs/SpecRepo.ts";
import { isRollStock, rollGradeNamed, supplierMaterialOf } from "../stock/rollGrades.ts";
import {
  activeMachines,
  conversionSteps,
  isRouted,
  pickedMachines,
  rememberMachines,
  routeOpOf,
  strippingOperation,
  withMachines,
  withOutsideSteps,
} from "./conversionRoute.ts";
import { chooseStyle, ensureStyle, keptStyle, readStyles } from "./conversionStyle.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { QuoteRepo, rebuildOf, refusedQuantities } from "./QuoteRepo.ts";
import { quoteChargeItems } from "./quoteChargeItems.ts";
import { soldTheOtherWay } from "./secondPrice.ts";

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

/**
 * How far (in dollars) an order line's price each, to 4 decimals, may leave it from the minimum its
 * quantity was quoted at before the line is a lot at that amount instead.
 */
const LOT_IF_OFF_BY = 0.05;

const isBoardCombination = Schema.is(BoardCombination);

const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;

/**
 * Score parts in inches to sixteenths, dropping any that round to nothing (at most 12).
 * Each score's position along the blank is rounded, not each part, so the parts still add
 * up to the blank (and a laminated box's sleeve, cut to the same scores, lines up).
 */
const scoreParts = (inches: ReadonlyArray<number>) => {
  const out: Array<number> = [];
  let at = 0;
  let placed = 0;
  for (const part of inches) {
    at += Number.isFinite(part) && part > 0 ? part : 0;
    const next = Math.round(at * 16);
    if (next - placed > 0) out.push(next - placed);
    placed = next;
  }
  return out.slice(0, 12);
};

/**
 * A laminated quote's inner sleeve of its own size, for the item: its blank and cross scores
 * in sixteenths, the scores placed as the outer's are so they add up to its length. Nothing
 * when the sleeve is the outer's size (the item works it out from the outer's).
 */
const innerSizeOf = (size: SpecDraft["innerSize"]) => {
  if (!size) return {};
  const cross = scoreParts(size.crossIn);
  const width = sixteenths(size.blankWidthIn);
  const length =
    cross.length > 0 ? cross.reduce((a, b) => a + b, 0) : sixteenths(size.blankLengthIn);
  return width > 0 && length > 0
    ? { innerBlankWidth16ths: width, innerBlankLength16ths: length, innerCrossScores16ths: cross }
    : {};
};

/** How many blanks sit across the ordered sheet (its deckle) and along it (its chop). */
export interface SheetPlacement {
  readonly across: number;
  readonly along: number;
  /** The blank's length runs across the sheet. */
  readonly turned: boolean;
}

/**
 * `up` blanks `blankW` × `blankL` on a `sheetW` × `sheetL` sheet, inches: a full grid of
 * them first, then the fewest rows that hold them; turned only when `mayTurn` (a blank with
 * corrugator scores keeps its width across). Every blank across the deckle when nothing fits
 * (what RL One did before it read the layout).
 */
export const placeOnSheet = (
  up: number,
  blankW: number,
  blankL: number,
  sheetW: number,
  sheetL: number,
  mayTurn: boolean,
): SheetPlacement => {
  const flat: SheetPlacement = { across: Math.max(1, up), along: 1, turned: false };
  if (up <= 1 || !(blankW > 0 && blankL > 0 && sheetW > 0 && sheetL > 0)) return flat;
  const fit = (span: number, piece: number) => Math.floor(span / piece + 1e-9);
  const ways = [
    { turned: false, across: fit(sheetW, blankW), along: fit(sheetL, blankL) },
    ...(mayTurn ? [{ turned: true, across: fit(sheetW, blankL), along: fit(sheetL, blankW) }] : []),
  ];
  for (const w of ways) {
    if (w.across * w.along === up) return w;
  }
  for (const w of ways) {
    for (let across = Math.min(w.across, up); across >= 1; across--) {
      if (up % across === 0 && up / across <= w.along) {
        return { across, along: up / across, turned: w.turned };
      }
    }
  }
  return flat;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The stored results as the engine wrote them; anything unreadable is empty. */
const storedResult = (v: unknown): CalcResult => {
  const r = isRecord(v) ? v : {};
  const arr = <T>(x: unknown) => (Array.isArray(x) ? (x as ReadonlyArray<T>) : []);
  const otherPrice = storedOtherPrice(r);
  return {
    columns: arr(r.columns),
    rows: arr(r.rows),
    summary: arr(r.summary),
    warnings: arr(r.warnings),
    nearBreaks: arr(r.nearBreaks),
    oneTime: arr(r.oneTime),
    alternatives: arr(r.alternatives),
    ...(otherPrice === null ? {} : { otherPrice }),
  };
};

const decodeNoteBlocks = Schema.decodeUnknownOption(Schema.Array(QuoteNoteBlock));

const BoardRow = Schema.Struct({
  kind: Schema.Literals(["supplier", "stock"]),
  id: Schema.Int,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  deckle16ths: Schema.NullOr(Schema.Int),
  chop16ths: Schema.NullOr(Schema.Int),
});
type BoardRow = typeof BoardRow.Type;
const decodeBoards = Schema.decodeUnknownEffect(Schema.Array(BoardRow));
const decodeBookSuppliers = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      code: Schema.String,
      supplierCode: Schema.String,
      supplierName: Schema.String,
    }),
  ),
);
/** The board list, and the supplier on file of each board price book that names one. */
interface BoardList {
  readonly rows: ReadonlyArray<BoardRow>;
  readonly books: ReadonlyMap<string, PricedOn>;
}
const noBoards: BoardList = { rows: [], books: new Map() };
/** A supplier's name without its case, punctuation or "Ltd", to match a price list's by. */
const plainName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(ltd|limited|inc|corp|co)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** The supplier a quoted board was priced on; its code is null when none on file goes with it. */
interface PricedOn {
  readonly supplier: string;
  readonly supplierCode: string | null;
}
/** The requirements page as plain text lines, for the spec's special requirements. */
const requirementsText = (doc: unknown): string => {
  const blocks = decodeNoteBlocks(doc);
  if (blocks._tag === "None") return "";
  return blocks.value
    .flatMap((b) => {
      const text = b.text.trim();
      if (b.type === "divider") return [];
      if (text === "") return [];
      if (b.type === "bullet") return [`- ${text}`];
      if (b.type === "todo") return [`[${b.checked ? "x" : " "}] ${text}`];
      return [text];
    })
    .join("\n");
};

/** Same size either way round, to a sixteenth. */
const sameSheet = (row: BoardRow, sheet: { readonly w: number; readonly l: number }) => {
  if (row.deckle16ths === null || row.chop16ths === null) return false;
  const w = sixteenths(sheet.w);
  const l = sixteenths(sheet.l);
  return (
    (row.deckle16ths === w && row.chop16ths === l) || (row.deckle16ths === l && row.chop16ths === w)
  );
};

/** The pieces a product is made of, each its own item; none for a product made as one. */
const piecesOf = (draft: SpecDraft | null): ReadonlyArray<SpecPieceDraft> =>
  draft?.kit?.pieces ?? [];

/**
 * The die's finished size and trim, as the item keeps them: die and trim always add up to the
 * sheet to the 1/16", so the trim is what the die leaves on it.
 */
const dieSizeOf = (die: SpecDraft["dieSize"], sheetDeckle16ths: number, sheetChop16ths: number) => {
  if (!die) return {};
  const dieWidth16ths = sixteenths(die.widthIn);
  const dieLength16ths = sixteenths(die.lengthIn);
  if (dieWidth16ths === 0 || dieLength16ths === 0) return {};
  const trim = (sheet: number, finished: number, asked: number) =>
    sheet > 0 ? Math.max(0, sheet - finished) : sixteenths(asked);
  return {
    dieWidth16ths,
    dieLength16ths,
    trimDeckle16ths: trim(sheetDeckle16ths, dieWidth16ths, die.trimWidthIn),
    trimChop16ths: trim(sheetChop16ths, dieLength16ths, die.trimLengthIn),
  };
};

/**
 * A blank on its ordered sheet, as the spec keeps it: sizes and sheet in sixteenths, the
 * number out across the deckle by along the chop (the engine's layout, else worked out from
 * the blank and the sheet), and the scores. A blank with scores is as long and wide as they
 * add up to, so a cut to its scores (a laminated box's sleeve) is the blank to the 1/16",
 * unless its size was set by hand on the quote: the item then keeps that size, marked Manual.
 */
const layOut = (b: {
  readonly blankW: number;
  readonly blankL: number;
  readonly blankManual?: boolean | undefined;
  readonly numberUp: number;
  readonly layout: SheetPlacement | undefined;
  readonly orderedSheet:
    | { readonly widthIn: number; readonly lengthIn: number; readonly custom: boolean }
    | undefined;
  readonly scores: SpecDraft["scores"];
  readonly dieSize?: SpecDraft["dieSize"];
}) => {
  const mill = b.scores ? scoreParts(b.scores.mill) : [];
  const cross = b.scores ? scoreParts(b.scores.cross) : [];
  const sum = (parts: ReadonlyArray<number>) => parts.reduce((x, y) => x + y, 0);
  const placed: SheetPlacement =
    b.layout && b.layout.across * b.layout.along === b.numberUp
      ? b.layout
      : placeOnSheet(
          b.numberUp,
          b.blankW,
          b.blankL,
          b.orderedSheet?.widthIn ?? 0,
          b.orderedSheet?.lengthIn ?? 0,
          !b.scores,
        );
  // A turned blank is kept as it sits on the sheet: the spec's blank width is the one across
  // the deckle, as the job sheet multiplies it by the number out deckle.
  const turned = placed.turned && !b.scores;
  const sheetDeckle16ths = b.orderedSheet ? sixteenths(b.orderedSheet.widthIn) : 0;
  const sheetChop16ths = b.orderedSheet ? sixteenths(b.orderedSheet.lengthIn) : 0;
  return {
    blankWidth16ths:
      mill.length && !b.blankManual ? sum(mill) : sixteenths(turned ? b.blankL : b.blankW),
    blankLength16ths:
      cross.length && !b.blankManual ? sum(cross) : sixteenths(turned ? b.blankW : b.blankL),
    ...(b.blankManual ? { blankManual: true } : {}),
    ...(b.scores ? { millScores16ths: mill, crossScores16ths: cross } : {}),
    // Scores set by hand on the quote stay as typed on the item, with their reverse lines.
    ...(b.scores?.manual
      ? {
          scoresManual: true,
          crossReverseScores: (b.scores.reverse ?? []).filter((l) => l >= 1 && l < cross.length),
        }
      : {}),
    numberOutDeckle: placed.across,
    numberOutChop: placed.along,
    ...(sheetDeckle16ths > 0 && sheetChop16ths > 0
      ? { sheetDeckle16ths, sheetChop16ths, sheetCustom: b.orderedSheet?.custom ?? true }
      : {}),
    ...dieSizeOf(b.dieSize, sheetDeckle16ths, sheetChop16ths),
  };
};

/**
 * A second blank on sheets of its own (`SpecDraft.second`, a partition's short pieces) as the
 * item's component 2: its blank, number out, sheet and pieces a unit.
 */
const secondComponentOf = (second: SpecDraft["second"]) => {
  if (!second) return {};
  const laid = layOut({
    blankW: second.blankWidthIn,
    blankL: second.blankLengthIn,
    numberUp: Math.max(1, Math.round(second.numberUp)),
    layout: second.layout,
    orderedSheet: second.orderedSheet,
    scores: undefined,
  });
  return {
    blank2Width16ths: laid.blankWidth16ths,
    blank2Length16ths: laid.blankLength16ths,
    numberOutDeckle2: Math.max(1, laid.numberOutDeckle),
    numberOutChop2: Math.max(1, laid.numberOutChop),
    ...(laid.sheetDeckle16ths !== undefined && laid.sheetChop16ths !== undefined
      ? { sheet2Deckle16ths: laid.sheetDeckle16ths, sheet2Chop16ths: laid.sheetChop16ths }
      : {}),
    pieces2PerUnit: Math.max(1, Math.round(second.piecesPerUnit)),
  };
};

/**
 * The pallet the quote is for, as text: the size typed on its pallet, else the one its pallet
 * charge names, else the one the engine laid the load on. Blank when it says none.
 */
const palletSizeOf = (run: QuoteRun, chargedFor: string): string => {
  const inputs: Readonly<Record<string, unknown>> = { ...run.inputs };
  for (const typed of [inputs.freight, inputs.pallet]) {
    if (!isRecord(typed)) continue;
    const [w, l] = [Number(typed.palletW), Number(typed.palletL)];
    if (w > 0 && l > 0) return `${inchesText(w)} × ${inchesText(l)}`;
  }
  if (saysPalletSize(chargedFor)) return chargedFor.trim();
  const laid = run.result.pallet?.load.pallet;
  return laid ? `${inchesText(laid.w)} × ${inchesText(laid.l)}` : "";
};

/** The artwork and CAD types whose content type is not `image/…`, quoted for SQL. */
const DRAWING_TYPES = ["ai", "eps", "ard", "cf2"]
  .flatMap((ext) => ATTACHMENT_FILE_TYPES[ext]?.contentType ?? [])
  .map((type) => `'${type}'`)
  .join(", ");

/**
 * File types that are artwork, a drawing or a picture whatever they are called: they go on the
 * item for everyone who sees items. Anything else that nobody marked as a drawing (a PDF, an
 * office document, an email) may be the customer's PO or letter.
 */
const DRAWING_FILE = `(a.drawing IS NOT NULL OR a.content_type LIKE 'image/%'
  OR a.content_type IN (${DRAWING_TYPES}))`;

/**
 * What a supplier does and what is bought in, for the job notes: the route has the supplier's
 * step, and these say what it is in the quote's words.
 */
const outsideNotes = (work: NonNullable<SpecDraft["outsideWork"]>): ReadonlyArray<string> => {
  const named = (kind: (typeof work)[number]["kind"]) =>
    work
      .filter((w) => w.kind === kind)
      .map((w) => withoutMoney(w.label))
      .filter((label) => label !== "")
      .join(", ");
  const [outside, parts, extras] = [named("outside"), named("bought_in"), named("extra")];
  return [
    ...(outside === "" ? [] : [`Outside work: ${outside}`]),
    ...(parts === "" ? [] : [`Bought-in parts: ${parts}`]),
    ...(extras === "" ? [] : [`Extras: ${extras}`]),
  ];
};

/** What a quoted board is called when the item has none on file, for its job sheet. */
const typedBoard = (
  picked: { readonly supplierMaterialId: number | null; readonly stockBoardPartId: number | null },
  board: BoardSpec | null,
  name: string | null | undefined,
  kit: boolean,
): ReadonlyArray<string> | null => {
  const said = withoutMoney(name ?? "");
  return kit ||
    board !== null ||
    said === "" ||
    // The engine's own name for the line, when nobody typed what it is.
    /^(Board line \d+|Blank|Stock sheet)$/.test(said) ||
    picked.supplierMaterialId !== null ||
    picked.stockBoardPartId !== null
    ? null
    : [`Board as quoted: ${said} (not picked from the board list)`];
};

/** The rates a quote was priced with and the board it takes, which pick Auto's supplier. */
interface PricedAt {
  readonly ctx: QuotingContext;
  readonly msf: number;
}
const pricedAt = (ctx: QuotingContext, column: CalcColumn | undefined): PricedAt => ({
  ctx,
  msf:
    column?.msf ??
    (column?.orderSheets ?? []).reduce(
      (msf, s) => msf + (s.sheets * s.sheetW * s.sheetL) / 144_000,
      0,
    ),
});
/** The board an item already has. */
interface OwnBoard {
  readonly supplierMaterialId: number | null;
  readonly stockBoardPartId: number | null;
}
const innerBoardOf = (item: SpecWithoutHistory | null): OwnBoard | null =>
  item === null
    ? null
    : {
        supplierMaterialId: item.innerSupplierMaterialId,
        stockBoardPartId: item.innerStockBoardPartId,
      };

/** What the engine says the job is, with its route checked against RL One's machines. */
interface Analysis {
  readonly draft: SpecDraft | null;
  readonly column: CalcColumn | undefined;
  readonly run: QuoteRun;
  /** The machines RL One has. */
  readonly known: ReadonlySet<string>;
  /** The machines picked for steps without one. */
  readonly picked: ReadonlyMap<string, string>;
}
const decodeToday = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));
const decodeAccountCurrency = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ currencyCode: Schema.String })),
);
const decodeAddresses = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, onFile: Schema.Int, usual: Schema.Boolean })),
);
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, description: Schema.String })),
);
/** A component of the item a quote rebuilds. */
const OldComponent = Schema.Struct({
  seq: Schema.Int,
  specNo: Schema.NullOr(Schema.String),
  notes: Schema.String,
  /** The reference of a piece an earlier quote made; blank for any other. */
  altRef: Schema.String,
});
/** How a piece names the quote that made it: "Quote CPP1001, long piece". */
const PIECE_REF = /^Quote [^,]+, ./;
const decodeOldComponents = Schema.decodeUnknownEffect(Schema.Array(OldComponent));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ woNo: Schema.Int })));

/** The item a quote rebuilds, and what stays as it is on it (`ItemRebuilds`). */
export interface RebuiltItem {
  /** The version the quote was filled in from. */
  readonly old: SpecWithoutHistory;
  readonly keepPrices: boolean;
  /** What else stays the item's by choice. */
  readonly keep: ReadonlyArray<RebuildKeep>;
  readonly keepSteps: ReadonlyArray<string>;
}

/** The item version a quote became. */
export interface ConvertedItem {
  readonly specNo: string;
  readonly versionNo: number;
  /** The items of the product's pieces. */
  readonly pieces: ReadonlyArray<{ readonly specNo: string; readonly versionNo: number }>;
  readonly orderNo: number | null;
}

/** Quote types whose size is the flat blank's: the item's finished size is not on them. */
const FLAT_TYPES: ReadonlyArray<QuoteTypeId> = ["diecut", "specialty"];

/**
 * Turns a won (or approved) quote into an RL One spec, and optionally a sales order for one
 * of its breaks, through the existing spec and sales-order services, in one transaction
 * (docs/quoting.md, "Convert").
 *
 * Mapping: description from the engine's `toSpec()` (else `describe()`), box and blank sizes
 * in sixteenths, number out across the deckle by along the chop (the engine's sheet layout),
 * the ordered sheet (stock or custom) and the glue flap, die cut and print flags; the board (the
 * supplier grade or stock board picked in the convert dialog, else the one that matches the
 * quote's board), the RL One style that matches the quote's, joint, closure, pallet quantity,
 * die and ink colours where the quote holds them; the chosen breaks as the spec's quantity
 * breaks (cost per 1000 = unit cost × 1000, price each = the quoted unit price, price pinned);
 * one-time charges as LOT spec charges; the route rows whose rate row names an active RL One
 * machine; the requirements page as special requirements; and the job notes: quote and board,
 * print colours (and which are custom inks), the engine's job lines, the sheets to order with
 * scores, the quote's internal notes, and route steps without a machine. The delivery address
 * is the one picked, else the quote's Ship to, else the customer's default. A job sheeted off
 * a roll (chipboard partitions, the sheeter) takes the roll grade its material matches as its
 * board (`stock/rollGrades.ts`), so its jobs count in roll demand.
 * When it raises an order, the one-time charges also become that order's non-recurring
 * charges, so the first invoice bills them.
 * The item keeps the quote's engine inputs (`spec_costings`), so it shows what it was costed
 * at and can be recosted; its price unit (a quote priced per M sells per thousand); the
 * minimum order value in force; the hand holes; and how it is joined. The quote's files go on
 * it too: drawings and artwork for everyone, other documents for staff who see prices and
 * contacts (docs/attachments.md, "A quote's files on its item").
 * The spec starts pending; raising an order approves it first (only approved specs order).
 *
 * Kits and pieces (docs/quoting.md, "Kits and pieces"): a kitted quote's spec becomes a kit of
 * the components the dialog names; a product of pieces that each need their own blank
 * (`toSpec().kit`: a custom quote's board lines) becomes a kit of an item per piece, each with
 * its blank, sheet, board and cutting steps; a laminated box's inner sleeve gets the board the
 * quote priced it on. A partition is one item (Trello card 121): its long pieces the blank, its
 * short pieces component 2 when cut separately, and its pieces listed (`partitionPieces`).
 */
export class ConvertQuote extends Context.Service<
  ConvertQuote,
  {
    readonly preview: (
      quoteNo: number,
      /** At the quote's second price; omit for what its copy gives. */
      otherPrice?: boolean,
    ) => Effect.Effect<QuoteConversionPreview, NotFound, CurrentUser>;
    readonly convert: (
      input: ConvertQuoteInput,
    ) => Effect.Effect<
      ConvertQuoteResult,
      NeedsConfirming | NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
    /**
     * Converts a quote that rebuilds an item (docs/quoting.md, "Rebuild an item from a quote")
     * onto that item, as its next version, in the caller's transaction (`ItemRebuilds`).
     */
    readonly convertOnto: (
      input: ConvertQuoteInput,
      item: RebuiltItem,
    ) => Effect.Effect<
      ConvertedItem,
      NeedsConfirming | NotFound | InvalidState | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/quoting/ConvertQuote") {
  static readonly layer = Layer.effect(
    ConvertQuote,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quotes = yield* QuoteRepo;
      const engines = yield* QuoteEngines;
      const specs = yield* SpecRepo;
      const orders = yield* SalesOrderRepo;
      const kits = yield* KitRepo;
      const boardBuying = yield* BoardPurchasing;
      const decisions = yield* BoardDecisions;

      /** Active codes of a kind, in the order staff list them. */
      const activeCodes = (kind: string) =>
        sql`
          SELECT code, description FROM reference_codes
          WHERE kind = ${kind} AND active ORDER BY sort_order, code
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);

      /** The engine's spec for one column, and which of its route steps have a machine. */
      const analyse = Effect.fn("ConvertQuote.analyse")(function* (
        quoteType: QuoteTypeId,
        inputs: unknown,
        results: CalcResult,
        seq: number,
        ctx: QuotingContext,
        machines: ConvertQuoteInput["machines"] = undefined,
        /** The machines on file, when they are read already. */
        active?: ReadonlySet<string>,
      ) {
        const column: CalcColumn | undefined = results.columns[seq - 1];
        const run = engines.run(quoteType, inputs, ctx);
        const known = active ?? (yield* activeMachines(sql));
        const picked = yield* pickedMachines(machines, known);
        const drafted =
          column === undefined ? null : engines.toSpec(quoteType, run.inputs, column, ctx);
        const draft = drafted === null ? null : withMachines(drafted, known, picked);
        return { draft, column, run, known, picked } satisfies Analysis;
      });

      /** Every active board: supplier grades and stock board parts. */
      const loadBoards = Effect.fn("ConvertQuote.loadBoards")(function* () {
        const [rows, books] = yield* Effect.all(
          [
            sql`
          SELECT 'supplier' AS kind, sm.id, m.grade, m.flute_code AS "fluteCode",
                 su.code AS "supplierCode", su.name AS "supplierName",
                 NULL::text AS "partNo", NULL::int AS "deckle16ths", NULL::int AS "chop16ths"
          FROM supplier_materials sm
          JOIN materials m ON m.id = sm.material_id
          JOIN suppliers su ON su.code = sm.supplier_code
          WHERE sm.active AND m.active AND NOT su.inactive
          UNION ALL
          SELECT 'stock', p.id, m.grade, m.flute_code, NULL, NULL, p.part_no,
                 p.deckle_16ths, p.chop_16ths
          FROM parts p JOIN materials m ON m.id = p.material_id
          WHERE p.kind = 'board' AND p.is_stock_board AND p.active
          ORDER BY grade, kind DESC, "supplierName", "partNo"
        `.pipe(Effect.flatMap(decodeBoards), Effect.orDie),
            sql`
          SELECT b.code, su.code AS "supplierCode", su.name AS "supplierName"
          FROM board_price_books b JOIN suppliers su ON su.code = b.supplier_code
        `.pipe(Effect.flatMap(decodeBookSuppliers), Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        return {
          rows,
          books: new Map(
            books.map((b) => [b.code, { supplier: b.supplierName, supplierCode: b.supplierCode }]),
          ),
        };
      });

      /**
       * Whose price a quoted board was worked out on, null for none. They are called what the board
       * list calls them, whatever their price book is called. A book that names no supplier goes by
       * its own name, and the supplier of that name is found under it.
       */
      const pricedOn = (
        { rows, books }: BoardList,
        board: BoardSpec,
        priced: PricedAt,
      ): PricedOn | null => {
        const from = priced.ctx.board.resolve(board, priced.msf);
        if (!from.ok || from.supplier === "") return null;
        if (board.custom?.supplierCode) {
          return { supplier: from.supplier, supplierCode: board.custom.supplierCode };
        }
        const linked =
          board.custom || from.bookCode === null ? undefined : books.get(from.bookCode);
        if (linked !== undefined) return linked;
        const named = plainName(from.supplier);
        const found =
          named === ""
            ? undefined
            : rows.find((r) => r.supplierName !== null && plainName(r.supplierName) === named);
        return {
          supplier: found?.supplierName ?? from.supplier,
          supplierCode: found?.supplierCode ?? null,
        };
      };

      /** Whether an RL One board is the quote's board: same grade, flute and liner. */
      const matcherFor = (board: BoardSpec | null) => {
        const query = board === null ? null : stockBoardQuery(board);
        return (r: BoardRow) => {
          if (query === null) return false;
          const grade = parseStockGrade(r.grade, r.fluteCode);
          return grade !== null && stockBoardMatches(query, grade);
        };
      };

      /**
       * The board to use for a quoted board: a stock sheet of the size it is cut from, when RL
       * One stocks that size in that grade; else the grade from the price book's supplier, else
       * from anyone. Null when nothing matches.
       */
      const suggestFor = (
        list: BoardList,
        board: BoardSpec | null,
        stockSheet: { readonly w: number; readonly l: number } | undefined,
        priced: PricedAt,
        /** The board of the item the quote rebuilds, which it keeps while the quote is of it. */
        own: OwnBoard | null = null,
      ): { readonly kind: BoardRow["kind"]; readonly id: number } | null => {
        const { rows } = list;
        const mine =
          own === null
            ? undefined
            : rows.find(
                (r) =>
                  r.id === (r.kind === "stock" ? own.stockBoardPartId : own.supplierMaterialId),
              );
        if (board === null) return mine === undefined ? null : { kind: mine.kind, id: mine.id };
        const matches = matcherFor(board);
        const kept = mine !== undefined && matches(mine) ? mine : undefined;
        const stock = stockSheet
          ? kept?.kind === "stock" && sameSheet(kept, stockSheet)
            ? kept
            : rows.find((r) => r.kind === "stock" && matches(r) && sameSheet(r, stockSheet))
          : undefined;
        // A board typed on the quote names its supplier; otherwise the price book does, the one
        // Auto priced it from included.
        const from = pricedOn(list, board, priced);
        const supplier = rows.filter((r) => r.kind === "supplier" && matches(r));
        const pick =
          stock ??
          supplier.find((r) => r.id === kept?.id && kept.kind === "supplier") ??
          supplier.find(
            (r) => from?.supplierCode != null && r.supplierCode === from.supplierCode,
          ) ??
          supplier[0];
        return pick ? { kind: pick.kind, id: pick.id } : null;
      };

      /** Who each of a quote's quantities was priced on, and the board that goes with it. */
      const pricedByOf = (
        list: BoardList,
        board: BoardSpec | null,
        stockSheet: { readonly w: number; readonly l: number } | undefined,
        columns: ReadonlyArray<{ readonly seq: number; readonly priced: PricedAt }>,
        own: OwnBoard | null = null,
      ): ReadonlyArray<ConversionPricedBy> =>
        board === null
          ? []
          : columns.flatMap(({ seq, priced }) => {
              const from = pricedOn(list, board, priced);
              return from === null
                ? []
                : [
                    {
                      seq,
                      ...from,
                      suggestedBoard: suggestFor(list, board, stockSheet, priced, own),
                    },
                  ];
            });

      /** The board list's own entry for roll stock that has no roll grade: a supplier's first. */
      const listedRollStock = (rows: ReadonlyArray<BoardRow>, quoted: string) => {
        const listed = rows.filter((r) => isRollStock(r.grade, quoted));
        const pick = listed.find((r) => r.kind === "supplier") ?? listed[0];
        return pick ? { kind: pick.kind, id: pick.id } : null;
      };

      /** Every active board, those matching the quote's board first, and the one to use. */
      const boardsFor = Effect.fn("ConvertQuote.boardsFor")(function* (
        draft: SpecDraft | null,
        priced: PricedAt,
        old: SpecWithoutHistory | null,
      ) {
        const list = yield* loadBoards();
        const { rows } = list;
        const quoted = draft?.rollGrade;
        const roll = quoted === undefined ? null : yield* rollGradeNamed(sql, quoted);
        const sameBoard = matcherFor(draft?.board ?? null);
        const matches = (r: BoardRow) =>
          sameBoard(r) ||
          (roll !== null
            ? r.grade.toLowerCase() === roll.code.toLowerCase()
            : quoted !== undefined && isRollStock(r.grade, quoted));
        const boards = rows.map(
          (r) =>
            new ConversionBoard({
              kind: r.kind,
              id: r.id,
              grade: r.grade,
              fluteCode: r.fluteCode,
              supplierCode: r.supplierCode,
              supplierName: r.supplierName,
              partNo: r.partNo,
              sheetW: r.deckle16ths === null ? null : r.deckle16ths / 16,
              sheetL: r.chop16ths === null ? null : r.chop16ths / 16,
              matches: matches(r),
            }),
        );
        const suggested =
          quoted === undefined
            ? suggestFor(list, draft?.board ?? null, draft?.stockSheet, priced, old)
            : roll === null
              ? listedRollStock(rows, quoted)
              : roll.supplierMaterialId === null
                ? null
                : { kind: "supplier" as const, id: roll.supplierMaterialId };
        const sorted = [...boards].sort((a, b) => Number(b.matches) - Number(a.matches));
        const rollGrade =
          quoted === undefined
            ? null
            : {
                quoted,
                code: roll?.code ?? null,
                supplierCode: roll?.supplierCode ?? null,
                adds: roll?.canAdd ?? false,
              };
        return { boards: sorted, suggested, list, rollGrade };
      });

      /** A quoted board's matches and suggestion, for a piece or an inner sleeve. */
      const boardChoices = (
        list: BoardList,
        board: BoardSpec | null,
        stockSheet: { readonly w: number; readonly l: number } | undefined,
        priced: PricedAt,
        columns: ReadonlyArray<{ readonly seq: number; readonly priced: PricedAt }>,
        own: OwnBoard | null = null,
      ) => ({
        matchingBoards: list.rows
          .filter(matcherFor(board))
          .map((r) => ({ kind: r.kind, id: r.id })),
        suggestedBoard: suggestFor(list, board, stockSheet, priced, own),
        pricedBy: pricedByOf(list, board, stockSheet, columns, own),
      });

      const styleFor = Effect.fn("ConvertQuote.styleFor")(function* (
        quoteType: QuoteTypeId,
        draft: SpecDraft | null,
        old: SpecWithoutHistory | null,
        /** The styles and flutes on file, when they are read already. */
        onFile?: Effect.Success<ReturnType<typeof readStyles>>,
      ) {
        if (!draft?.style && old === null) return null;
        const { styles, flutes } = onFile ?? (yield* readStyles(sql));
        const board = draft?.board ?? draft?.suppliedBoard;
        // A board with no flute picked prices in the wall's default, so that is what it is made in.
        const flute = board ? (board.flute ?? DEFAULT_BOARD_FLUTE[board.wall]) : null;
        const material = draft?.rollGrade ?? draft?.boardLabel ?? null;
        const its = styles.find((st) => st.id === old?.styleId);
        const own =
          old === null || its === undefined
            ? null
            : keptStyle(
                styles,
                flutes,
                its.id,
                draft?.style,
                flute,
                // Quoted as the type the item reads as: nobody changed what it is.
                rebuildTypeOf(
                  {
                    partition: old.partitionPieces,
                    styleNo: its.styleNo,
                    styleText: its.description,
                    description: old.description,
                    innerSleeve: old.innerSleeve,
                    dieCut: old.dieCut,
                    dieRef: old.dieRef,
                    blankLayout: its.blankLayout,
                  },
                  null,
                ) === quoteType,
                material,
              );
        if (own !== null || !draft?.style) return own;
        return chooseStyle(styles, flutes, draft.style, flute, material);
      });

      const preview = Effect.fn("ConvertQuote.preview")(function* (
        quoteNo: number,
        otherPrice?: boolean,
      ) {
        const saved = yield* quotes.get(quoteNo);
        const ctx = yield* quotes.context(saved);
        const quoteType = saved.quoteType as QuoteTypeId;
        const other =
          (otherPrice ?? saved.copy.prices === "other")
            ? soldTheOtherWay({ ...saved, quoteType, breaks: [] }, ctx)
            : null;
        const quote =
          other === null ? saved : { ...saved, inputs: other.inputs, results: other.results };
        const first = quote.breaks.find((b) => b.quantity > 0) ?? quote.breaks[0];
        const a = yield* analyse(
          quoteType,
          quote.inputs,
          storedResult(quote.results),
          first?.seq ?? 1,
          ctx,
          // No machine is picked yet, so none is refused.
        ).pipe(Effect.orDie);
        const { ratesKey } = engines.engine(quoteType);
        const steps = (route: ReadonlyArray<SpecRouteDraft>) =>
          conversionSteps(ratesKey, route, a.known);
        const priced = pricedAt(ctx, a.column);
        // One that rebuilds an item offers the item's own board and style where they still fit.
        const old = saved.rebuild
          ? yield* specs.getWithoutHistory(saved.rebuild).pipe(Effect.orDie)
          : null;
        const { boards, suggested, list, rollGrade } = yield* boardsFor(a.draft, priced, old);
        const columns = storedResult(quote.results).columns;
        const perBreak = quote.breaks.flatMap(({ seq }) =>
          columns[seq - 1] === undefined ? [] : [{ seq, priced: pricedAt(ctx, columns[seq - 1]) }],
        );
        const style = yield* styleFor(quoteType, a.draft, old);
        const palletSize = palletSizeOf(a.run, quote.copy.palletSize);
        const pieces: Array<ConversionPiece> = [];
        for (const p of piecesOf(a.draft)) {
          const choices = boardChoices(list, p.board, p.stockSheet, priced, perBreak);
          pieces.push(
            new ConversionPiece({
              key: p.key,
              label: p.label,
              perUnit: p.perUnit,
              blankW: p.blankWidthIn,
              blankL: p.blankLengthIn,
              boardLabel: p.boardLabel,
              boardRequired: p.board !== null,
              board: p.board,
              ...choices,
              steps: steps(p.route),
            }),
          );
        }
        const inner = a.draft?.innerBoard;
        const innerBoard = inner
          ? new ConversionInnerBoard({
              boardLabel: inner.boardLabel,
              board: inner.board,
              ...boardChoices(
                list,
                inner.board,
                inner.stockSheet,
                priced,
                perBreak,
                innerBoardOf(old),
              ),
            })
          : null;
        return new QuoteConversionPreview({
          quoteNo: quote.quoteNo,
          ratesKey,
          boardLabel: a.draft?.boardLabel ?? a.run.description.boardLabel,
          boardRequired: a.draft?.board != null,
          board: a.draft?.board ?? null,
          rollGrade,
          boards,
          suggestedBoard: suggested,
          pricedBy:
            rollGrade === null
              ? pricedByOf(list, a.draft?.board ?? null, a.draft?.stockSheet, perBreak, old)
              : [],
          style: a.draft?.style ?? "",
          suggestedStyle:
            style === null
              ? null
              : {
                  id: style.id,
                  styleNo: style.styleNo,
                  fluteCode: style.fluteCode,
                  description: style.description,
                },
          palletQty: Math.max(0, Math.round(a.draft?.palletQty ?? 0)),
          palletSize,
          suggestedPalletType: palletTypeOfSize(palletSize, yield* activeCodes("pallet_type")),
          chargedTooling: chargedTooling(
            quoteType,
            a.run.inputs,
            storedResult(quote.results).oneTime,
          ),
          unconfirmedCharges: storedResult(quote.results)
            .oneTime.filter((c) => c.toConfirm)
            .map(({ key, label }) => ({ key, label })),
          dieRef: a.draft?.dieRef ?? "",
          dieCut: a.draft?.dieCut ?? false,
          colours: a.draft?.printed ? Math.max(0, Math.round(a.draft.colours)) : 0,
          inkNames: (a.draft?.inks ?? []).map(inkName),
          steps: steps(a.draft?.route ?? []),
          kit: quoteType === "kitting",
          pieces,
          innerBoard,
          // An approver who approved it knowing the cost is missing stands behind its prices.
          unpriced: unpricedBreaks(quote.results, saved.breaks).map((u) => ({
            ...u,
            typed: u.typed || saved.approvedWithoutCost,
          })),
          missingSize: missingQuoteSize(quoteType, quote.inputs),
          freight: saved.breaks.flatMap(({ seq }) => {
            const each = freightEach(quote.results, seq);
            return each === null ? [] : [{ seq, each }];
          }),
        });
      });

      /**
       * The quote's files, on the item it becomes (docs/attachments.md, "A quote's files on its
       * item"), sharing their stored content; the quote keeps its own. A drawing keeps its
       * revision and approval. A document that may be the customer's PO or letter is kept as an
       * original quote file, which staff without prices and contacts (the shop floor) never see.
       */
      const carryFiles = (quoteId: number, specId: number) =>
        sql`
          INSERT INTO attachments (spec_id, file_name, content_type, size_bytes, content,
                                   storage_key, note, uploaded_by, uploaded_at, original_quote,
                                   source_path, drawing, revision, approved_at, approved_by,
                                   copied_from_id)
          SELECT ${specId}::int, a.file_name, a.content_type, a.size_bytes, a.content,
                 a.storage_key, a.note, a.uploaded_by, a.uploaded_at,
                 a.original_quote OR NOT ${sql.literal(DRAWING_FILE)}, a.source_path,
                 a.drawing, a.revision, a.approved_at, a.approved_by, a.id
          FROM attachments a WHERE a.quote_id = ${quoteId}
            AND NOT EXISTS (
              SELECT 1 FROM attachments d WHERE d.spec_id = ${specId}
                AND (d.copied_from_id = a.id OR d.id = a.copied_from_id
                     OR d.copied_from_id = a.copied_from_id))
          ORDER BY a.uploaded_at, a.id
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);

      /**
       * What came with an old quote goes on the item it becomes (docs/quote-import.md): where
       * it was read from and who checked it, and the prices of its letter.
       */
      const carryOldQuote = Effect.fn("ConvertQuote.carryOldQuote")(function* (
        quoteId: number,
        specId: number,
      ) {
        yield* sql`
          UPDATE specs s
          SET ai_source_file = q.ai_source_file, ai_converted_at = q.ai_converted_at,
              ai_confidence = q.ai_confidence, ai_notes = q.ai_notes,
              ai_reviewed_at = q.ai_reviewed_at, ai_reviewed_by = q.ai_reviewed_by
          FROM quotes q WHERE q.id = ${quoteId} AND s.id = ${specId}
        `;
        yield* sql`
          INSERT INTO spec_price_history (spec_id, priced_on, quantity, price, price_unit_code,
                                          currency_code, increase_pct, source, created_by)
          SELECT ${specId}::int, h.priced_on, h.quantity, h.price, h.price_unit_code,
                 h.currency_code, h.increase_pct, h.source, h.created_by
          FROM spec_price_history h WHERE h.quote_id = ${quoteId}
          ON CONFLICT DO NOTHING
        `;
      }, Effect.orDie);

      /**
       * The components a rebuilt item had: the ones its pieces take over, each by the name it
       * goes by in the kit, and what else goes in it.
       */
      const oldComponents = Effect.fn("ConvertQuote.oldComponents")(function* (
        old: SpecWithoutHistory,
      ) {
        const rows = yield* sql`
          SELECT c.seq, cs.item_no AS "specNo", c.notes, coalesce(cv.alt_ref, '') AS "altRef"
          FROM spec_components c
          JOIN spec_versions v ON v.id = c.spec_version_id
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN specs cs ON cs.id = c.component_spec_id
          LEFT JOIN spec_versions cv ON cv.spec_id = cs.id AND cv.version_no = cs.latest_version
          WHERE s.item_no = ${old.specNo} AND v.version_no = ${old.versionNo}
          ORDER BY c.seq
        `.pipe(Effect.flatMap(decodeOldComponents), Effect.orDie);
        const made = rows.filter((r) => r.specNo !== null && PIECE_REF.test(r.altRef));
        return { made, others: rows.filter((r) => !made.includes(r)).map((r) => r.seq) };
      });

      /** The transaction of `convert`, and of `convertOnto` for the item the quote rebuilds. */
      const place = Effect.fn("ConvertQuote.place")(function* (
        input: ConvertQuoteInput,
        rebuilt: RebuiltItem | null,
      ) {
        return yield* Effect.gen(function* () {
          const old = rebuilt?.old ?? null;
          const keepPrices = rebuilt?.keepPrices === true;
          const done = rebuilt === null ? "converted" : "applied to the item";
          if (input.order !== undefined) {
            yield* holdNumbers(
              sql,
              ...(input.order.addToOrderNo === undefined ? (["sales_order"] as const) : []),
              "job",
            );
          }
          const saved = yield* quotes.lock(input.quoteNo);
          const wantsOther = input.otherPrice ?? saved.row.copyPrices === "other";
          const other = wantsOther
            ? soldTheOtherWay(
                {
                  quoteType: saved.row.quoteType as QuoteTypeId,
                  inputs: saved.row.inputs,
                  results: saved.row.results,
                  breaks: saved.breaks,
                },
                yield* quotes.context(saved.row),
              )
            : null;
          if (other === null && input.otherPrice === true) {
            return yield* new ValidationFailed({
              message: "The quote has no second price to sell",
            });
          }
          const locked =
            other === null
              ? saved
              : {
                  ...saved,
                  row: { ...saved.row, inputs: other.inputs, results: other.results },
                  breaks: other.breaks,
                };
          const { row } = locked;
          const key = row.reference;
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "Quote", key, message }));
          if (row.specId !== null) {
            return yield* refuse(`The quote is already converted to item ${row.specNo}`);
          }
          const rebuilds = rebuildOf(row);
          if (rebuilds !== null && rebuilt === null) {
            return yield* refuse(
              `The quote rebuilds item ${rebuilds.specNo}: apply it to that item instead of converting it to a new one`,
            );
          }
          if (row.status === "lost") return yield* refuse(`A lost quote cannot be ${done}`);
          if (row.customerCode === null) {
            return yield* refuse("Pick a customer before converting the quote");
          }
          if (row.aiSourceFile !== null && row.aiReviewedAt === null) {
            return yield* refuse(
              "The quote was converted by AI and nobody has checked it; check it against its file and mark it checked before it is converted",
            );
          }
          // An item keeping its prices sells at none of the quote's.
          if (locked.needsApproval && !keepPrices) {
            return yield* refuse(
              rebuilt === null
                ? "The quote needs approval before it is converted"
                : "The quote's prices need approval before the item takes them. Submit it for approval from its status, or keep the item's prices",
            );
          }
          if (input.supplierMaterialId !== undefined && input.stockBoardPartId !== undefined) {
            return yield* new ValidationFailed({
              message: "Pick one board: a supplier's grade or a stock board, not both",
            });
          }
          const boughtIn = input.boughtIn;
          const quoteType = row.quoteType as QuoteTypeId;
          // A kitted quote's components (1.4): items or bought-in parts, as the dialog asked.
          const extraComponents = input.components ?? [];
          if (extraComponents.length > 0 && quoteType !== "kitting") {
            return yield* new ValidationFailed({
              message: "Only a kitted quote takes components: list them on the item page",
            });
          }
          if (extraComponents.length > 0 && boughtIn !== undefined) {
            return yield* new ValidationFailed({
              message: "A bought-in kit is bought whole and takes no components",
            });
          }
          if (
            quoteType === "kitting" &&
            boughtIn === undefined &&
            input.order !== undefined &&
            extraComponents.length === 0
          ) {
            return yield* new ValidationFailed({
              message:
                "List the kit's components to order it: the items and bought-in parts that go into one kit",
            });
          }

          // The customer's price increases since the quote date, when asked for: each unit price
          // is raised once, as a requote with the increase raises it.
          const since = input.withIncrease
            ? yield* customerIncreasesSince(sql, row.customerCode, row.quoteDate)
            : null;
          if (input.withIncrease && since === null) {
            return yield* refuse(
              "No customer price increase has taken effect since this quote's date",
            );
          }
          const raised = (unitPrice: number) =>
            since === null
              ? Math.max(0, unitPrice)
              : roundUnitPrice(Math.max(0, unitPrice) * since.factor);

          // A price an approver did not approve is not the customer's to order.
          const refused = keepPrices ? [] : refusedQuantities(locked);
          const offered = locked.breaks.filter(
            (b) => !refused.some((q) => sameQuantity(q, b.quantity)),
          );
          const asked = [
            ...(input.breakSeqs ?? []),
            ...(input.order ? [input.order.breakSeq] : []),
          ];
          const barred = locked.breaks.find((b) => asked.includes(b.seq) && !offered.includes(b));
          if (barred) {
            return yield* refuse(
              `The price at ${intText(barred.quantity)} was not approved; convert the others, or have it approved first`,
            );
          }

          // The breaks the spec carries, in quantity order.
          const bySeq = new Map(offered.map((b) => [b.seq, b]));
          const seqs = input.breakSeqs ?? offered.map((b) => b.seq);
          const chosen: Array<(typeof offered)[number]> = [];
          for (const seq of new Set(seqs)) {
            const b = bySeq.get(seq);
            if (!b)
              return yield* new ValidationFailed({ message: `The quote has no break ${seq}` });
            chosen.push(b);
          }
          chosen.sort((a, b) => a.quantity - b.quantity);
          if (chosen.length === 0) {
            return yield* new ValidationFailed({ message: "The quote has no priced breaks" });
          }
          if (chosen.length > MAX_SPEC_BREAKS && !keepPrices) {
            return yield* new ValidationFailed({
              message: `An item holds at most ${MAX_SPEC_BREAKS} quantity breaks; choose which to carry`,
            });
          }
          // What the rest works from, read together: each alone is a trip to the database.
          const [quoteCtx, active, boardList, stylesOnFile, stripping, palletTypes, [address]] =
            yield* Effect.all(
              [
                quotes.context(row),
                activeMachines(sql),
                // A bought-in product is not made here, so it needs no board.
                boughtIn === undefined ? loadBoards() : Effect.succeed(noBoards),
                readStyles(sql),
                strippingOperation(sql),
                activeCodes("pallet_type"),
                sql`
                SELECT id, count(*) OVER ()::int AS "onFile",
                       (is_default OR (id = ${row.shipToAddressId}) IS TRUE) AS usual
                FROM delivery_addresses
                WHERE customer_code = ${row.customerCode} AND active
                ORDER BY (id = ${row.shipToAddressId}) IS TRUE DESC, is_default DESC, number LIMIT 1
              `.pipe(Effect.flatMap(decodeAddresses), Effect.orDie),
              ],
              { concurrency: "unbounded" },
            );
          // The minimum order value the item's breaks carry: the company's, or a custom quote's
          // minimum order when that is higher. A break the quote sold for less keeps what it
          // came to, so an order at the quoted price is never below its own minimum.
          const minimumOrder = Math.max(
            quoteCtx.settings.minBreakValue,
            quoteType === "custom" ? customRates(quoteCtx).minOrderCharge : 0,
          );
          const qtyBreaks: Array<SpecQtyBreakInput> = [];
          for (const b of chosen) {
            const quantity = Math.round(b.quantity);
            if (quantity <= 0 || qtyBreaks.some((q) => q.quantity === quantity)) {
              return yield* new ValidationFailed({
                message: `Break ${b.seq} (${b.quantity}) cannot be an item quantity break`,
              });
            }
            const priceEach = r4(raised(b.unitPrice));
            const minOrderValue = r2(Math.min(minimumOrder, quantity * priceEach));
            qtyBreaks.push({
              quantity,
              totalCostPer1000: r4(Math.max(0, b.unitCost) * 1000),
              priceEach,
              priceFixed: true,
              ...(minOrderValue > 0 ? { minOrderValue } : {}),
            });
          }
          const orderBreak =
            input.order === undefined ? undefined : bySeq.get(input.order.breakSeq);
          if (input.order !== undefined && orderBreak === undefined) {
            return yield* new ValidationFailed({
              message: `The quote has no break ${input.order.breakSeq} to order`,
            });
          }
          const orderQty =
            input.order === undefined || orderBreak === undefined
              ? undefined
              : (input.order.quantity ?? Math.round(orderBreak.quantity));
          if (orderQty !== undefined && orderQty <= 0) {
            return yield* new ValidationFailed({
              message: `Break ${orderBreak!.seq} (${orderBreak!.quantity}) has no order quantity`,
            });
          }
          // Priced as order entry prices it (docs/sales.md): a quantity the quote priced takes
          // its price; one between breaks takes the break below only when whoever converts
          // chose it (`priceBreakSeq`), never the break picked above it.
          const quoted = orderQty === undefined ? null : quotedPriceFor(offered, orderQty);
          const priceBreak = quoted?.exact ?? quoted?.below;
          if (orderQty !== undefined && priceBreak === undefined) {
            const smallest = Math.min(
              ...offered.filter((b) => b.quantity > 0).map((b) => b.quantity),
            );
            return yield* new ValidationFailed({
              message: `The quote has no price for ${orderQty}: its smallest break is ${smallest}. Order at least ${smallest}, or requote for this quantity`,
            });
          }
          if (
            input.order !== undefined &&
            priceBreak !== undefined &&
            (input.order.priceBreakSeq ?? quoted?.exact?.seq) !== priceBreak.seq
          ) {
            return yield* new ValidationFailed({
              message: `The quote has no price for ${orderQty}: use its price for ${Math.round(priceBreak.quantity)}, or requote for this quantity`,
            });
          }
          const unpriced = unpricedBoardMessage(row.results, [
            ...chosen.map((b) => b.quantity),
            ...(priceBreak === undefined ? [] : [priceBreak.quantity]),
          ]);
          if (unpriced !== null && !keepPrices) {
            // A typed price was checked and agreed though no cost is behind it (an old quote read
            // from its letter), or an approver approved it knowing that: whoever converts may keep
            // it. One RL One worked out and nobody looked at can't be.
            const used = new Set([...chosen, ...(priceBreak === undefined ? [] : [priceBreak])]);
            const typed =
              row.approvedWithoutCost ||
              unpricedBreaks(row.results, [...used]).every((b) => b.typed);
            if (!typed || (boughtIn === undefined && input.acceptNoCost !== true)) {
              return yield* refuse(`${unpriced} The quote cannot be ${done} until then.`);
            }
          }
          const unsized = missingQuoteSize(quoteType, row.inputs);
          if (unsized !== null) {
            return yield* refuse(
              `${unsized}. Enter it (requote it, if it was sent) before it is ${done}.`,
            );
          }

          // What the engine says the job is, for the ordered (or first chosen) break.
          const ctx = quoteCtx;
          const results = storedResult(row.results);
          const main = orderBreak ?? chosen[0]!;
          const { draft, column, run, known, picked } = yield* analyse(
            quoteType,
            row.inputs,
            results,
            main.seq,
            ctx,
            input.machines,
            active,
          );
          // Asked of every quote, whoever saved it: from here the floor is told that number.
          if (boughtIn === undefined) {
            // The quantity being made alone: a die only a bigger run is made with cuts none of it.
            yield* askFirst([
              ...run.result.warnings.filter((w) => isOldBlank(w) || isSheetTooSmall(w)),
              ...(run.result.overLayout ?? [])
                .filter((o) => o.quantities === undefined || o.quantities.includes(main.quantity))
                .map(overLayoutDoubt),
            ]);
          }
          const routeDrafts = draft?.route ?? [];
          // A die only another break is made with is not this order's.
          const oneTime = oneTimeForQty(results.oneTime, column?.qty);
          const boardLabel = draft?.boardLabel ?? run.description.boardLabel;
          // A product of several pieces: an item per piece, and this one a kit of them. A
          // bought-in product is bought whole.
          const pieces = boughtIn === undefined ? piecesOf(draft) : [];
          const kitPieces = pieces.length > 0;

          // Boards: as picked, else the one matching what the quote priced. A bought-in
          // product is not made here, so it needs none.
          const { rows } = boardList;
          const topChoice: ConversionBoardChoice | undefined =
            input.supplierMaterialId !== undefined || input.stockBoardPartId !== undefined
              ? {
                  ...(input.supplierMaterialId === undefined
                    ? {}
                    : { supplierMaterialId: input.supplierMaterialId }),
                  ...(input.stockBoardPartId === undefined
                    ? {}
                    : { stockBoardPartId: input.stockBoardPartId }),
                }
              : undefined;
          const pickBoard = Effect.fn("ConvertQuote.pickBoard")(function* (
            choice: ConversionBoardChoice | null | undefined,
            board: BoardSpec | null,
            stockSheet: { readonly w: number; readonly l: number } | undefined,
            what: string,
            label: string | null,
            own: OwnBoard | null = null,
          ) {
            if (choice?.supplierMaterialId !== undefined && choice.stockBoardPartId !== undefined) {
              return yield* new ValidationFailed({
                message: `Pick one board${what}: a supplier's grade or a stock board, not both`,
              });
            }
            let supplierMaterialId = choice?.supplierMaterialId ?? null;
            let stockBoardPartId = choice?.stockBoardPartId ?? null;
            if (supplierMaterialId === null && stockBoardPartId === null) {
              const suggested = suggestFor(
                boardList,
                board,
                stockSheet,
                pricedAt(ctx, column),
                own,
              );
              if (suggested?.kind === "supplier") supplierMaterialId = suggested.id;
              if (suggested?.kind === "stock") stockBoardPartId = suggested.id;
              if (suggested === null && board !== null) {
                return yield* new ValidationFailed({
                  message: `Pick the board to buy${what}: no active RL One board grade matches ${
                    label || "the quote's board"
                  }. Pick another board, or have it added to the board list first (Setup › Board grades)`,
                });
              }
            }
            // One on the list is active: it was read for that.
            if (
              supplierMaterialId !== null &&
              !rows.some((r) => r.kind === "supplier" && r.id === supplierMaterialId)
            ) {
              const onFile = yield* sql`
                SELECT 1 FROM supplier_materials sm
                JOIN materials m ON m.id = sm.material_id
                WHERE sm.id = ${supplierMaterialId} AND sm.active AND m.active
              `.pipe(Effect.orDie);
              if (onFile.length === 0) {
                return yield* new ValidationFailed({
                  message: `Supplier board ${supplierMaterialId} is not an active board grade`,
                });
              }
            }
            return { supplierMaterialId, stockBoardPartId };
          });
          interface PickedBoard {
            readonly supplierMaterialId: number | null;
            readonly stockBoardPartId: number | null;
          }
          const noBoard: PickedBoard = { supplierMaterialId: null, stockBoardPartId: null };
          const quotedMsf = column?.msf ?? 0;
          /**
           * The linerboard combination an item needs of its own: the one typed on the quote, or
           * what the board is made of with the liners upgraded that the quote prices per liner
           * (docs/quoting.md, "Liner upgrades"), so the board order and the job sheet ask the mill
           * for them. None when the item's grade has the same one already, and none of the upgrades
           * when another board was picked for the item, or a stock sheet, which comes as it is.
           */
          const combinationFor = Effect.fn("ConvertQuote.combinationFor")(function* (
            board: BoardSpec | null | undefined,
            picked: PickedBoard,
          ) {
            if (!board || (picked.supplierMaterialId === null && picked.stockBoardPartId === null))
              return undefined;
            const matches = matcherFor(board);
            const asQuoted = rows.some(
              (r) => r.kind === "supplier" && r.id === picked.supplierMaterialId && matches(r),
            );
            const make = asQuoted ? ctx.board.resolve(board, quotedMsf).make : undefined;
            if (board.combination === undefined && make === undefined) return undefined;
            const [material] = yield* sql<{ combination: unknown }>`
              SELECT m.board_combination AS combination FROM materials m
              WHERE m.id = coalesce(
                (SELECT sm.material_id FROM supplier_materials sm
                 WHERE sm.id = ${picked.supplierMaterialId}),
                (SELECT bp.material_id FROM parts bp WHERE bp.id = ${picked.stockBoardPartId}))
            `.pipe(Effect.orDie);
            const grades = isBoardCombination(material?.combination) ? material.combination : null;
            const quoted =
              board.combination ??
              (make ? combinationOfMake(make, board.flute, grades) : undefined);
            return quoted === undefined || (grades && sameCombination(grades, quoted))
              ? undefined
              : quoted;
          });
          // A job cut from a roll: its roll grade, unless another board was picked. With no grade
          // to match, the item has none until someone picks it, as the dialog says.
          const rollGrade =
            topChoice === undefined && draft?.rollGrade !== undefined
              ? yield* rollGradeNamed(sql, draft.rollGrade)
              : null;
          // Roll stock with no roll grade is still on the board list under its own name.
          const listed =
            topChoice === undefined && rollGrade === null && draft?.rollGrade !== undefined
              ? listedRollStock(rows, draft.rollGrade)
              : null;
          const mainBoard =
            boughtIn !== undefined || kitPieces
              ? noBoard
              : rollGrade !== null
                ? { ...noBoard, supplierMaterialId: yield* supplierMaterialOf(sql, rollGrade) }
                : yield* pickBoard(
                    listed === null
                      ? topChoice
                      : listed.kind === "supplier"
                        ? { supplierMaterialId: listed.id }
                        : { stockBoardPartId: listed.id },
                    draft?.board ?? null,
                    draft?.stockSheet,
                    "",
                    boardLabel,
                    old,
                  );
          // A laminated box's inner sleeve, on the board the quote priced it on.
          const inner = boughtIn === undefined && !kitPieces ? draft?.innerBoard : undefined;
          const innerBoard = inner
            ? yield* pickBoard(
                input.innerBoard,
                inner.board,
                inner.stockSheet,
                " for the inner sleeve",
                inner.boardLabel,
                innerBoardOf(old),
              )
            : noBoard;
          const pieceBoards: Array<PickedBoard> = [];
          for (const [i, p] of pieces.entries()) {
            pieceBoards.push(
              yield* pickBoard(
                input.pieceBoards?.[i] ?? topChoice,
                p.board,
                p.stockSheet,
                ` for the ${p.label.toLowerCase()}`,
                p.boardLabel,
              ),
            );
          }
          // The quote's style unless another was picked, added to Styles when RL One does not
          // have it in the quote's flute.
          const quotedStyle =
            input.styleId === undefined
              ? yield* styleFor(quoteType, draft, old, stylesOnFile)
              : null;
          const styleId =
            input.styleId ??
            (quotedStyle === null
              ? null
              : yield* ensureStyle(sql, quotedStyle, stylesOnFile.flutes));

          // Delivery: as picked, else the quote's Ship to, else the customer's default address,
          // else the only one they have. With several to choose from, nobody guesses.
          let deliveryAddressId: number | null = input.deliveryAddressId ?? null;
          if (input.deliveryAddressId === undefined && old !== null) {
            deliveryAddressId = row.shipToAddressId ?? old.deliveryAddressId;
          } else if (input.deliveryAddressId === undefined) {
            const known = address !== undefined && (address.usual || address.onFile === 1);
            if (
              address !== undefined &&
              !known &&
              input.order !== undefined &&
              input.order.addToOrderNo === undefined
            ) {
              return yield* new ValidationFailed({
                message: `The customer has ${address.onFile} delivery addresses and none is their default: pick where the order ships`,
              });
            }
            deliveryAddressId = known ? address.id : null;
          }

          // Route: rows on an active RL One machine; the rest go to the job notes. A
          // bought-in product has no route. A kit of pieces keeps the unit's own steps
          // (assembly); each piece takes the steps that cut it.
          const quotedWork = (draft?.outsideWork ?? []).flatMap((w) => w.step ?? []);
          const processes = new Set(
            quotedWork.length > 0 || routeDrafts.some((r) => r.outsideProcessCode)
              ? (yield* activeCodes("outside_process")).map((p) => p.code)
              : [],
          );
          // Outside work is a step of its own; one whose process is not in Codes stays a note.
          const outsideWork =
            boughtIn === undefined ? quotedWork.filter((w) => processes.has(w.process)) : [];
          const routeOf = (drafts: ReadonlyArray<SpecRouteDraft>, numberUp: number) =>
            drafts
              .filter((r) => isRouted(r, known))
              .map((r) => ({
                label: r.label,
                op: routeOpOf(
                  { ...r, machineCode: r.machineCode! },
                  numberUp,
                  processes,
                  stripping,
                ),
              }));
          const runsOf = (drafts: ReadonlyArray<SpecRouteDraft>) => {
            const steps = drafts.flatMap((r) =>
              isRouted(r, known) && r.machineCode !== null && !r.piece
                ? [{ ...r, machineCode: r.machineCode }]
                : [],
            );
            // A supplier's step is on a machine only standing in for the work.
            const outside = steps.filter((s) => s.outsideProcessCode);
            return [
              ...repeatedMachines(steps),
              ...typedSteps(steps.filter((s) => !outside.includes(s))),
              ...outsideNotes(
                outside.flatMap((s) =>
                  s.words ? [{ kind: "outside" as const, label: s.words }] : [],
                ),
              ),
            ];
          };
          const numberUp = Math.max(
            1,
            Number.isFinite(draft?.numberUp) ? Math.round(draft!.numberUp) : 1,
          );
          const made = boughtIn === undefined;
          const route: ReadonlyArray<SpecRouteOpInput> = made
            ? yield* withOutsideSteps(
                sql,
                routeOf(kitPieces ? (draft?.kit?.route ?? []) : routeDrafts, numberUp),
                outsideWork,
              )
            : [];
          const unrouted: Array<string> = [];
          const unroutedLabels: Array<string> = [];
          for (const r of made ? routeDrafts : []) {
            if (isRouted(r, known)) continue;
            unroutedLabels.push(r.label);
            unrouted.push(
              `${r.label}${r.machineCode ? ` (machine ${r.machineCode} not in RL One)` : ""}: ` +
                `set-up ${Math.round(r.setupMinutes)} min, ${intText(r.runPerHour)} ${r.basis}/h, ` +
                `${r.operators} operator${r.operators === 1 ? "" : "s"}`,
            );
          }

          // A step that cuts a piece is that piece's job's to say.
          const onPieces = new Set(pieces.flatMap((p) => p.route.map((r) => r.label)));
          const unitUnrouted = unroutedLabels.filter((label) => !onPieces.has(label));

          // What the quote worked out goes in the item's internal notes, for the office: the
          // item holds the style, board, print, sheet and scores itself, so the job sheet
          // prints them without notes. Job notes, printed on every docket, get only a step the
          // floor must do that the route cannot show.
          const notes: Array<string> = [
            `From quote ${row.reference}${row.title ? `: ${row.title}` : ""}`,
          ];
          if (boughtIn !== undefined) {
            notes.push(
              boughtIn === "supplier_despatch"
                ? "Bought in: the supplier ships it to the customer"
                : "Bought in: received into stock, then shipped",
            );
          }
          if (since !== null) {
            notes.push(
              `Prices raised ${r2(since.pct)}% from the quote's, for the price increases since ${row.quoteDate}: ${since.increases
                .map((i) => `${i.name} (${i.effectiveDate})`)
                .join(", ")}`,
            );
          }
          if (draft?.style) notes.push(`Style: ${draft.style}`);
          if (boardLabel) notes.push(`Board: ${boardLabel}`);
          if (draft?.printed) {
            notes.push(`Print: ${jobPrintText(draft.colours, draft.inks)}`);
          }
          if (kitPieces) {
            notes.push(
              `Made as a kit of its pieces, each on its own job: ${pieces
                .map((p) => `${p.label} × ${p.perUnit}`)
                .join(", ")}`,
            );
          }
          notes.push(...(draft?.jobNotes ?? []));
          const sheets = draft?.sheets.length ? draft.sheets : (column?.orderSheets ?? []);
          if (sheets.length > 0 && made) {
            notes.push(`Sheets to order for ${intText(column?.qty ?? main.quantity)}:`);
            for (const s of sheets) {
              notes.push(
                `- ${s.label ? `${s.label}: ` : ""}${sheetText(s)}${
                  s.boardLabel ? ` · ${s.boardLabel}` : ""
                }${s.scores ? ` · scores ${s.scores}` : ""}`,
              );
            }
          }
          // A charge quoted "to be confirmed" that nobody has priced yet: it is billed only once
          // someone adds it, so the item says so.
          const confirmed = input.confirmedCharges ?? {};
          const unconfirmed = oneTime.filter((c) => c.toConfirm && !((confirmed[c.key] ?? 0) > 0));
          if (unconfirmed.length > 0) {
            notes.push(
              `Quoted to be confirmed, not charged yet: ${unconfirmed.map((c) => c.label).join(", ")}`,
            );
          }
          const otherDies = results.oneTime.filter((c) => !oneTime.includes(c));
          if (otherDies.length > 0) {
            notes.push(
              `Quoted for other quantities only: ${otherDies.map((c) => c.label).join(", ")}`,
            );
          }
          if (results.otherPrice) {
            notes.push(
              `Also quoted ${results.otherPrice.label.toLowerCase()}: this item is ${results.otherPrice.ownLabel.toLowerCase()}`,
            );
          }
          if (row.internalNotes.trim() !== "") {
            notes.push("Quote notes:", row.internalNotes.trim());
          }
          notes.push(...unroutedTimes(unrouted));

          const worked =
            draft?.description ||
            [run.description.title, boardLabel].filter((s) => !!s).join(" · ") ||
            row.description;
          const description = convertedDescription(row.title, worked, run.description);
          if (worked !== "" && description !== worked) notes.push(`Quoted as: ${worked}`);
          const printed = draft?.printed ?? false;
          const colourCount = printed
            ? Math.min(MAX_PRINT_COLOURS, Math.max(1, Math.round(draft!.colours)))
            : 0;
          const dieRef = (input.dieRef ?? draft?.dieRef ?? "").trim();
          // The closure the quote priced, else the one its Join names. A Join the item's closure
          // does not say goes in the job notes, where the floor reads it.
          const join = row.join.trim();
          const joined = closureOfJoin(join);
          const closure = draft?.closure ?? joined ?? undefined;
          const joinNote = join !== "" && (joined === null || joined !== closure) ? join : null;
          // Sold per 1,000 on the quote, so priced per 1,000 on the item's orders and invoices;
          // breaks and price lists hold a price per piece whatever the unit.
          const perThousand =
            row.priceUnit === "per_m" && (yield* activeCodes("unit")).some((u) => u.code === "THO");
          const palletTypeCode =
            input.palletTypeCode !== undefined
              ? input.palletTypeCode
              : (old?.palletTypeCode ??
                palletTypeOfSize(palletSizeOf(run, row.palletSize), palletTypes));

          // A blank with scores is as long and wide as they add up to, so a cut to its
          // scores (a laminated box's sleeve) is the blank to the 1/16". A kit of pieces has
          // no blank of its own: its pieces do.
          const blank = kitPieces
            ? null
            : layOut({
                blankW: draft?.blankWidthIn ?? 0,
                blankL: draft?.blankLengthIn ?? 0,
                blankManual: draft?.blankManual,
                numberUp,
                layout: draft?.layout,
                orderedSheet:
                  draft?.orderedSheet ??
                  // The engine's first sheet to order, when the spec's blanks are cut from it.
                  (draft?.sheets[0] && Math.round(draft.sheets[0].up) === numberUp
                    ? {
                        widthIn: draft.sheets[0].sheetW,
                        lengthIn: draft.sheets[0].sheetL,
                        custom: true,
                      }
                    : undefined),
                scores: draft?.scores,
                dieSize: draft?.dieSize,
              });
          const nothingToCut =
            mainBoard.supplierMaterialId === null && mainBoard.stockBoardPartId === null;
          const instructions = row.specialInstructions.trim();
          const glueFlap16ths = kitPieces ? 0 : sixteenths(draft?.glueFlapIn ?? 0);
          const boardCombination = yield* combinationFor(draft?.board, mainBoard);
          // An item keeps one combination of its own, its outer board's: a sleeve whose liners
          // were upgraded is spelled out for the floor and whoever buys it.
          const sleeve =
            inner && innerBoard.stockBoardPartId === null
              ? ctx.board.resolve(inner.board, quotedMsf).make
              : undefined;
          const design: SpecDesignPatch = {
            description,
            // What the customer calls it (the copy's "Your ref") is the item's customer ref.
            ...(row.yourRef.trim() === "" ? {} : { customerRef: row.yourRef.trim() }),
            altRef: `Quote ${row.reference}`,
            contactId: row.contactId,
            styleId,
            deliveryAddressId,
            length16ths: sixteenths(draft?.lengthIn ?? run.description.dims?.length ?? 0),
            width16ths: sixteenths(draft?.widthIn ?? run.description.dims?.width ?? 0),
            depth16ths: sixteenths(draft?.depthIn ?? run.description.dims?.depth ?? 0),
            ...(blank ?? { blankWidth16ths: 0, blankLength16ths: 0 }),
            // A partition is one item, its pieces underneath (Trello card 121): the long pieces
            // a partition takes, the short pieces as component 2 on their own sheet when they
            // are cut separately, and the pieces and how they are cut.
            ...(!kitPieces && draft?.piecesPerUnit && draft.piecesPerUnit > 0
              ? { piecesPerUnit: Math.round(draft.piecesPerUnit) }
              : {}),
            ...(kitPieces ? {} : secondComponentOf(draft?.second)),
            ...(!kitPieces && draft?.partition ? { partitionPieces: draft.partition } : {}),
            ...(glueFlap16ths > 0 ? { glueFlap16ths } : {}),
            // A kit is die cut only when the finished unit is; its pieces have their own dies.
            dieCut: kitPieces ? (draft?.kit?.dieCut ?? false) : (draft?.dieCut ?? false),
            // A die that cuts whole pieces out of a trimmed sheet is a full die cut.
            ...(blank && "dieWidth16ths" in blank ? { dieCutType: "full" as const } : {}),
            dieRef: kitPieces && !draft?.kit?.dieCut ? "" : dieRef,
            ...(draft?.joint ? { joint: draft.joint } : {}),
            ...(closure === undefined ? {} : { closure }),
            ...(draft?.handHoles ? { handHoles: draft.handHoles } : {}),
            ...(perThousand ? { priceUnitCode: "THO" } : {}),
            ...mainBoard,
            ...(boardCombination === undefined ? {} : { boardCombination }),
            printed,
            printMethod: printed ? (draft?.printMethod ?? null) : null,
            // The quote's ink names; one it leaves unnamed is `Colour n`, to name on the item.
            colours: itemColours(colourCount, draft?.inks),
            palletTypeCode,
            palletQty: input.palletQty ?? Math.max(0, Math.round(draft?.palletQty ?? 0)),
            // The quote's bundles (box freight): the item is bundled in that many.
            ...(draft?.bundleQty && draft.bundleQty > 0
              ? { bundled: true, bundleQty: Math.round(draft.bundleQty) }
              : {}),
            boughtIn: boughtIn !== undefined,
            boughtInType: boughtIn ?? null,
            ...(draft?.innerSleeve && !kitPieces
              ? {
                  innerSleeve: true,
                  innerSupplierMaterialId: innerBoard.supplierMaterialId,
                  innerStockBoardPartId: innerBoard.stockBoardPartId,
                  ...innerSizeOf(draft.innerSize),
                  ...(draft.innerPieces ? { innerPieces: draft.innerPieces } : {}),
                }
              : {}),
            jobNotes: [
              ...(joinNote === null ? [] : [`Join: ${joinNote}`]),
              ...(sleeve ? [`Inner sleeve board: ${boardMakeText(sleeve)}`] : []),
              ...(made ? (draft?.floorNotes ?? []) : []),
              ...(made && !kitPieces && draft?.rollGrade !== undefined && nothingToCut
                ? [`Board: ${draft.rollGrade} (not on the board list)`]
                : []),
              ...outsideNotes(draft?.outsideWork ?? []),
              ...(made ? runsOf(kitPieces ? (draft?.kit?.route ?? []) : routeDrafts) : []),
              ...(typedBoard(
                mainBoard,
                draft?.board ?? null,
                // Only a custom quote's board lines carry a board in somebody's own words.
                quoteType === "custom" ? draft?.sheets[0]?.label : null,
                kitPieces,
              ) ?? []),
              ...(unitUnrouted.length > 0 ? [unroutedNote(unitUnrouted)] : []),
            ].join("\n"),
            internalNotes: notes.join("\n"),
            // What the customer's copy asked for prints on every job sheet of the item.
            specialRequirements: [requirementsText(row.notesDoc), instructions]
              .filter((text) => text !== "")
              .join("\n"),
            externalNotes: row.customerNotes,
          };
          // The number the item has now: it may have been renumbered since the quote took it.
          const itemNo = old?.specNo ?? row.itemNo;
          const spec = yield* specs.unread.create({
            customerCode: row.customerCode,
            ...(itemNo === null
              ? {}
              : {
                  quoted: {
                    itemNo,
                    versionNo: itemNo === row.itemNo ? row.itemVersion : 0,
                    reference: row.reference,
                    ...(old === null
                      ? {}
                      : {
                          reason: `Rebuilt from ${itemNumber(old.specNo, old.versionNo)} with quote ${row.reference}`,
                        }),
                  },
                }),
            ...(old === null
              ? design
              : rebuiltDesign(old, design, {
                  flat: FLAT_TYPES.includes(quoteType),
                  title: row.title,
                  keep: rebuilt?.keep ?? [],
                })),
            // Kept prices are for each of the item's own units.
            ...(old !== null && keepPrices ? { priceUnitCode: old.priceUnitCode } : {}),
            palletPrice: old !== null && keepPrices ? old.palletPrice : row.palletPrice,
            route:
              rebuilt === null ? route : withKeptSteps(route, rebuilt.old.route, rebuilt.keepSteps),
          });
          // Internal to conversion, so not part of the item's design: what the purchase order of
          // each outside step starts from.
          if (outsideWork.length > 0) {
            yield* sql`
              UPDATE spec_versions v SET outside_work = ${JSON.stringify(outsideWork)}::jsonb
              FROM specs s
              WHERE v.spec_id = s.id AND s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
            `.pipe(Effect.orDie);
          }
          if (made) {
            const { ratesKey } = engines.engine(quoteType);
            yield* rememberMachines(sql, engines, ctx, ratesKey, picked, known);
          }
          const specRef = { specNo: spec.specNo, versionNo: spec.versionNo };
          const itemBreaks: ReadonlyArray<SpecQtyBreakInput> =
            old !== null && keepPrices
              ? old.qtyBreaks.map((b) => {
                  // The cost is the quote's where it priced that quantity, board and all.
                  const now =
                    unpriced === null
                      ? qtyBreaks.find((q) => q.quantity === b.quantity)
                      : undefined;
                  const cost = now?.totalCostPer1000 ?? b.totalCostPer1000;
                  return {
                    quantity: b.quantity,
                    ...(cost === null ? {} : { totalCostPer1000: cost }),
                    ...(b.priceEach === null ? {} : { priceEach: b.priceEach }),
                    priceFixed: b.priceFixed,
                    ...(b.minOrderValue === null ? {} : { minOrderValue: b.minOrderValue }),
                  };
                })
              : qtyBreaks;
          yield* specs.unread.setQtyBreaks(specRef, itemBreaks);
          if (old !== null && keepPrices) {
            yield* specs.copyIncreases({ specNo: old.specNo, versionNo: old.versionNo }, specRef);
          }
          const charges = oneTime
            .map((c) => ({
              kind: c.kind,
              description: c.label.trim() || c.kind,
              price: r2(c.toConfirm ? (confirmed[c.key] ?? 0) : c.amount),
            }))
            .filter((c) => Number.isFinite(c.price) && c.price > 0);
          // A rebuilt item keeps the charges it has; the quote's come too with its prices.
          const specCharges: ReadonlyArray<SpecChargeInput> = [
            ...(old?.charges ?? []).flatMap(({ description, unitCode, price, amounts }) =>
              price === null
                ? []
                : [
                    {
                      description,
                      unitCode,
                      price,
                      amounts: amounts.flatMap((a) =>
                        a.amount === null ? [] : [{ quantity: a.quantity, amount: a.amount }],
                      ),
                    },
                  ],
            ),
            ...(keepPrices ? [] : charges)
              .filter((c) => !old?.charges.some((o) => o.description === c.description))
              .map(({ description, price }) => ({ description, price })),
          ];
          if (specCharges.length > 0) yield* specs.unread.setCharges(specRef, specCharges);

          // Each piece is an item for the same customer: its blank, sheet, board and the steps
          // that cut it. It is sold only in the kit, so its breaks (the kit's, times the pieces
          // a unit) carry no price; its cost is worked out on the item.
          const pieceRefs: Array<{
            readonly specNo: typeof spec.specNo;
            readonly versionNo: number;
          }> = [];
          // A piece the item already had is the same piece, rebuilt.
          const before = old === null ? { made: [], others: [] } : yield* oldComponents(old);
          for (const [i, p] of pieces.entries()) {
            const again = before.made.find(
              (c) => c.notes.toLowerCase() === p.label.toLowerCase(),
            )?.specNo;
            const up = Math.max(1, Math.round(p.numberUp));
            // The piece's own job is the one waiting for the machine, so its sheet says so.
            const waiting = p.route.filter((r) => !isRouted(r, known)).map((r) => r.label);
            const pieceBlank = layOut({
              blankW: p.blankWidthIn,
              blankL: p.blankLengthIn,
              numberUp: up,
              layout: p.layout,
              orderedSheet: p.orderedSheet,
              scores: undefined,
              dieSize: p.dieSize,
            });
            const pieceCombination = yield* combinationFor(p.board, pieceBoards[i]!);
            const created = yield* specs.unread.create({
              customerCode: row.customerCode,
              ...(again
                ? { quoted: { itemNo: again, versionNo: 0, reference: row.reference } }
                : {}),
              description: p.description,
              altRef: `Quote ${row.reference}, ${p.label.toLowerCase()}`,
              contactId: row.contactId,
              styleId: null,
              deliveryAddressId,
              length16ths: sixteenths(p.blankLengthIn),
              width16ths: sixteenths(p.blankWidthIn),
              depth16ths: 0,
              ...pieceBlank,
              dieCut: p.dieCut,
              dieRef: p.dieCut ? dieRef : "",
              ...(p.handHoles ? { handHoles: p.handHoles } : {}),
              joint: "none",
              closure: "none",
              ...pieceBoards[i]!,
              ...(pieceCombination === undefined ? {} : { boardCombination: pieceCombination }),
              printed: p.print !== undefined,
              printMethod: p.print ? "flexo" : null,
              colours: p.print ? itemColours(p.print.colours, p.print.inks) : [],
              palletQty: 0,
              internalNotes: [
                `From quote ${row.reference}: ${p.perUnit} in each ${description || "unit"} (item ${spec.specNo})`,
                ...p.jobNotes,
              ].join("\n"),
              jobNotes: [
                ...(p.floorNotes ?? []),
                ...runsOf(p.route),
                // Board the customer sends has its own note among the floor's.
                ...((p.floorNotes ?? []).some((note) => note.includes(CUSTOMER_BOARD_TEXT))
                  ? []
                  : (typedBoard(pieceBoards[i]!, p.board, p.boardLabel ?? p.label, false) ?? [])),
                ...(waiting.length > 0 ? [unroutedNote(waiting)] : []),
              ].join("\n"),
              route: routeOf(p.route, up).map((s, i) => ({ seq: (i + 1) * 10, ...s.op })),
            });
            const ref = { specNo: created.specNo, versionNo: created.versionNo };
            const quantities = [
              ...new Set(itemBreaks.map((b) => Math.max(1, Math.round(b.quantity * p.perUnit)))),
            ];
            yield* specs.unread.setQtyBreaks(
              ref,
              quantities.map((quantity) => ({ quantity, priceEach: 0, priceFixed: true })),
            );
            pieceRefs.push(ref);
          }
          const components: Array<SpecComponentInput> = [
            ...pieces.map((p, i) => ({
              componentSpecNo: pieceRefs[i]!.specNo,
              qtyPerKit: p.perUnit,
              notes: p.label,
            })),
            ...extraComponents,
          ];
          if (components.length > 0) yield* kits.setComponents(specRef, components);
          // What else went in the item still does, unless its components were listed again.
          if (old !== null && input.components === undefined && before.others.length > 0) {
            yield* sql`
              INSERT INTO spec_components (spec_version_id, seq, component_spec_id,
                                           component_part_id, supplier_code, unit_cost,
                                           qty_per_kit, notes, moq, overs_pct, setup_cost)
              SELECT nv.id, ${components.length}::int + row_number() OVER (ORDER BY c.seq),
                     c.component_spec_id, c.component_part_id, c.supplier_code, c.unit_cost,
                     c.qty_per_kit, c.notes, c.moq, c.overs_pct, c.setup_cost
              FROM specs s
              JOIN spec_versions ov ON ov.spec_id = s.id AND ov.version_no = ${old.versionNo}
              JOIN spec_versions nv ON nv.spec_id = s.id AND nv.version_no = ${spec.versionNo}
              JOIN spec_components c ON c.spec_version_id = ov.id
              WHERE s.item_no = ${spec.specNo} AND c.seq IN ${sql.in(before.others)}
            `.pipe(Effect.orDie);
          }

          let orderNo: number | null = null;
          if (input.order !== undefined && orderBreak !== undefined && orderQty !== undefined) {
            // Only approved items are ordered; a kit's pieces go with it.
            for (const ref of pieceRefs)
              yield* specs.unread.setStatus({ ...ref, status: "approved" });
            yield* specs.unread.setStatus({ ...specRef, status: "approved" });
            // Due the lead time the quote gave the customer from today, else the sales lead time
            // as order entry fills it in, on a day the plant works.
            const [[today], [account], chargeItemFor] = yield* Effect.all(
              [
                sql`
              SELECT ${
                row.leadTimeDays === null
                  ? sql`plant_due_on(${businessDate()}::date, sales_lead_days)`
                  : workingDaysAfter(sql, businessDate(), row.leadTimeDays)
              }::text AS day
              FROM system_parameters
            `.pipe(Effect.flatMap(decodeToday), Effect.orDie),
                // The order is in the customer's currency: for one on US dollars, the US$ price
                // the quote showed (its Canadian dollar unit price ÷ the quote's own US$ selling
                // divisor, rounded as the customer's copy rounds it), and the order keeps that
                // divisor. docs/sales.md, "Orders in US dollars".
                sql`
              SELECT currency_code AS "currencyCode" FROM customers
              WHERE code = ${row.customerCode}
            `.pipe(Effect.flatMap(decodeAccountCurrency), Effect.orDie),
                quoteChargeItems(sql),
              ],
              { concurrency: "unbounded" },
            );
            // A line added to an order is in that order's currency.
            const addTo =
              input.order.addToOrderNo === undefined
                ? null
                : yield* orders.get(input.order.addToOrderNo);
            const todays =
              addTo === null
                ? yield* saleCurrencyFor(sql, account?.currencyCode ?? "CAD")
                : yield* orderCurrency(sql, addTo.orderNo);
            const currency =
              isForeign(todays) && ctx.settings.usdSell > 0
                ? { ...todays, rate: ctx.settings.usdSell }
                : todays;
            const sold = priceBreak ?? orderBreak;
            // Billed at a minimum, the amount is what was agreed and the price each only follows from
            // it. Too many pieces for 4 decimals to come back to it (US$113.64 for 160,000) are
            // ordered as one lot at the amount.
            const minimumEach =
              other === null &&
              sold.quantity > 0 &&
              savedAtMinimum(row.results, row.priceOverrides, sold)
                ? ((sold.total / sold.quantity) * (since?.factor ?? 1)) / (currency.rate ?? 1)
                : null;
            const eachPrice =
              minimumEach !== null && isForeign(currency)
                ? minimumEach
                : piecePriceIn(raised(sold.unitPrice), currency);
            const linePrice = perThousand ? toUnitPrice(eachPrice, 1000, orderQty) : r4(eachPrice);
            const comesTo = r2((linePrice * orderQty) / (perThousand ? 1000 : 1));
            const lot = minimumEach === null ? null : r2(minimumEach * orderQty);
            const asLot =
              lot !== null &&
              Math.abs(comesTo - lot) > LOT_IF_OFF_BY &&
              (yield* activeCodes("unit")).some((u) => u.code === "LOT");
            // The numbers it takes are held from the start of the transaction (`holdNumbers` above).
            const placed = yield* orders
              .placeLine(
                {
                  ...specRef,
                  quantity: orderQty,
                  ...(asLot ? { price: lot, priceUnitCode: "LOT" } : { price: linePrice }),
                  // The quoted price is what was agreed, whatever break the item carries.
                  acceptBelowMinimum: true,
                  dueOn: input.order.requiredDate ?? (today!.day as IsoDate),
                  ...(addTo === null ? {} : { orderNo: addTo.orderNo }),
                  customerPo: input.order.customerOrderRef ?? addTo?.customerPo ?? "",
                  ...(row.contactId === null ? {} : { contactId: row.contactId }),
                },
                undefined,
                currency.rate ?? undefined,
                undefined,
                // A pallet too is charged what the quote said, not the standard US$ price.
                row.palletPrice === null || !isForeign(currency)
                  ? undefined
                  : amountIn(row.palletPrice, currency),
                // Agreed on the quote, and approved there when it had to be.
                true,
              )
              .pipe(
                // Taken below the minimum above, so this cannot happen.
                Effect.catchTag("BelowMinimumOrderValue", (e) => Effect.die(e)),
              );
            orderNo = placed.orderNo;
            // Plates, dies and tooling are billed once, on the order's first invoice
            // (rl-erp round 22; docs/departures.md, "Quote charges are billed on
            // the order").
            // Later orders from the spec, and repeat orders, get none.
            for (const c of charges) {
              yield* sql`
                INSERT INTO sales_order_charges ${sql.insert({
                  order_no: orderNo,
                  description: c.description,
                  // The charge item for it, so it is billed to that item's income account.
                  charge_type: chargeItemFor(c.kind),
                  // As the quote showed it, like the line's price.
                  value: amountIn(c.price, currency),
                  recurring: false,
                })}
              `.pipe(Effect.orDie);
            }
            // The truck freight worked out beside the price, for the pieces ordered: part of what
            // was quoted, so it is billed unless whoever converts says not to.
            const freight = freightEach(row.results, (priceBreak ?? orderBreak).seq);
            if (freight !== null && input.order.chargeFreight !== false) {
              yield* sql`
                INSERT INTO sales_order_charges ${sql.insert({
                  order_no: orderNo,
                  description: `Freight for ${itemNumber(spec.specNo, spec.versionNo)}`,
                  charge_type: chargeItemFor("freight"),
                  value: amountIn(r2(freight * orderQty), currency),
                  recurring: false,
                })}
              `.pipe(Effect.orDie);
            }
            // What the customer's copy asked for goes on the order too, for its acknowledgement
            // and BOL, under what an order it is added to says already.
            if (instructions !== "") {
              yield* sql`
                UPDATE sales_orders
                SET special_instructions = concat_ws(chr(10), nullif(special_instructions, ''),
                                                     ${instructions}::text)
                WHERE order_no = ${orderNo}
                  AND position(${instructions} IN special_instructions) = 0
              `.pipe(Effect.orDie);
            }
            // This line's jobs only: an open order it was added to has jobs already decided.
            if (input.order.sendForBoardDecision) {
              const jobs = yield* sql`
                SELECT w.wo_no AS "woNo" FROM works_orders w
                LEFT JOIN works_orders k ON k.wo_no = w.kit_wo_no
                JOIN sales_order_lines l
                  ON l.id = coalesce(w.sales_order_line_id, k.sales_order_line_id)
                WHERE l.id = ${placed.lineId} AND w.status <> 'cancelled' ORDER BY w.wo_no
              `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
              for (const { woNo } of jobs) {
                // A kit's own job, and one on stock board, has no board to decide on.
                if ((yield* boardBuying.forDecision(woNo)) === null) continue;
                yield* decisions.send({ woNo });
              }
            }
          }

          yield* carryFiles(row.id, spec.specId);
          if (row.aiSourceFile !== null) yield* carryOldQuote(row.id, spec.specId);
          // The item keeps what it was costed from, so it shows its costing and can be recosted.
          // Something bought in has a supplier's price instead.
          if (made) {
            const inputs = costingInputsOf(
              run.inputs,
              (old !== null && keepPrices ? itemBreaks : chosen).map(({ quantity }) => {
                const own = chosen.find((b) => Math.round(b.quantity) === Math.round(quantity));
                return {
                  quantity: Math.round(quantity),
                  columnKey: own && results.columns[own.seq - 1]?.key,
                };
              }),
            );
            yield* sql`
              INSERT INTO spec_costings (spec_version_id, quote_type, inputs, costed_at, costed_by)
              SELECT v.id, ${quoteType}, ${JSON.stringify(inputs)}::jsonb, now(), ${yield* actorId}
              FROM spec_versions v
              WHERE v.spec_id = ${spec.specId} AND v.version_no = ${spec.versionNo}
              ON CONFLICT (spec_version_id) DO NOTHING
            `.pipe(Effect.orDie);
          }
          // New die or plates the quote said it needs go on Tooling to order, with what the
          // customer is charged for them (Trello card 69). Nothing is bought until someone
          // raises the PO.
          const chargeOf = (kind: "die" | "plates") =>
            r2(
              oneTime
                .filter((c) => c.kind === kind)
                .reduce(
                  (total, c) =>
                    total + Math.max(0, c.toConfirm ? (confirmed[c.key] ?? 0) : c.amount),
                  0,
                ),
            );
          // Whoever converts says which; else the quote's ticks, and what it charges for when the
          // job is made here. A die's number doesn't say it exists: a new one can have its number.
          const charged = chargedTooling(quoteType, run.inputs, oneTime);
          // An item being rebuilt has been made before, so only what is ticked is new.
          const { newDie, newPlates } = input.newTooling ?? {
            newDie: row.newDieNeeded || (made && old === null && charged.die),
            newPlates: row.newPlateNeeded || (made && old === null && charged.plates),
          };
          const plateColours =
            row.newPlateColours.length > 0
              ? row.newPlateColours
              : (draft?.inks ?? []).map(inkName).filter((name) => name !== "");
          const needs = [
            ...(newDie ? [{ kind: "die", colours: [], charge: chargeOf("die") }] : []),
            ...(newPlates
              ? [{ kind: "plate", colours: [...plateColours], charge: chargeOf("plates") }]
              : []),
          ];
          if (needs.length > 0) {
            const createdBy = yield* actorId;
            for (const n of needs) {
              yield* sql`
                INSERT INTO tooling_needs ${sql.insert({
                  kind: n.kind,
                  spec_id: spec.specId,
                  sales_order_no: orderNo,
                  quote_id: row.id,
                  colours: n.colours,
                  charge: Number.isFinite(n.charge) ? n.charge : 0,
                  created_by: createdBy,
                })}
              `.pipe(Effect.orDie);
            }
          }

          yield* quotes.recordConverted(row, {
            specId: spec.specId,
            versionNo: spec.versionNo,
            item: itemNumber(spec.specNo, spec.versionNo),
            orderNo,
          });
          return {
            specNo: spec.specNo,
            versionNo: spec.versionNo,
            pieces: pieceRefs,
            orderNo,
          };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      }, fewerTrips(sql));

      const convert = Effect.fn("ConvertQuote.convert")(function* (input: ConvertQuoteInput) {
        const result = yield* place(input, null);
        const quote = yield* quotes.get(input.quoteNo).pipe(Effect.orDie);
        return new ConvertQuoteResult({
          quote,
          specNo: result.specNo,
          pieceSpecNos: result.pieces.map((p) => p.specNo),
          salesOrderNo: result.orderNo,
        });
      }, fewerTrips(sql));

      return ConvertQuote.of({ preview, convert, convertOnto: place });
    }),
  );
}
