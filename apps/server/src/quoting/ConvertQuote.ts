import {
  ATTACHMENT_FILE_TYPES,
  BoardCombination,
  type BoardSpec,
  businessDate,
  ConversionBoard,
  ConversionInnerBoard,
  ConversionPiece,
  type ConvertQuoteInput,
  ConvertQuoteResult,
  type IsoDate,
  itemNumber,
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
  isRecord,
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
import * as Struct from "effect/Struct";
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
import { atOnce } from "../shared/atOnce.ts";
import { fewerTrips } from "../shared/fewerTrips.ts";
import { invalid, invalidState } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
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

const MAX_SPEC_BREAKS = 10;

/**
 * How far (in dollars) a line's price each, to 4 decimals, may leave it from the minimum its
 * quantity was quoted at before the line is a lot at that amount instead.
 */
const LOT_IF_OFF_BY = 0.05;

const isBoardCombination = Schema.is(BoardCombination);

const sixteenths = (inches: number) =>
  Number.isFinite(inches) && inches > 0 ? Math.round(inches * 16) : 0;
const atLeastOne = (n: number) => Math.max(1, Math.round(n));
const sum = (parts: ReadonlyArray<number>) => parts.reduce((total, part) => total + part, 0);

const linesOf = (...lines: ReadonlyArray<string | false | ReadonlyArray<string>>) =>
  lines.flatMap((line) => (line === false ? [] : line));

const versionOf = <V extends { readonly specNo: string; readonly versionNo: number }>({
  specNo,
  versionNo,
}: V): Pick<V, "specNo" | "versionNo"> => ({ specNo, versionNo });

/**
 * In sixteenths, without any that round to nothing (at most 12). Each score's position along the
 * blank is rounded, not each part, so they still add up to the blank.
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

/** Nothing when it is the outer's size. */
const innerSizeOf = (size: SpecDraft["innerSize"]) => {
  if (!size) return {};
  const cross = scoreParts(size.crossIn);
  const width = sixteenths(size.blankWidthIn);
  const length = cross.length > 0 ? sum(cross) : sixteenths(size.blankLengthIn);
  return (
    width > 0 &&
    length > 0 && {
      innerBlankWidth16ths: width,
      innerBlankLength16ths: length,
      innerCrossScores16ths: cross,
    }
  );
};

/** How many blanks sit across the ordered sheet (its deckle) and along it (its chop). */
export interface SheetPlacement {
  readonly across: number;
  readonly along: number;
  /** The blank's length runs across the sheet. */
  readonly turned: boolean;
}

/**
 * A full grid of `up` blanks first, then the fewest rows that hold them; turned only when `mayTurn`
 * (a blank with corrugator scores keeps its width across). Every blank across the deckle when
 * nothing fits.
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
    ...(otherPrice && { otherPrice }),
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
type BoardRef = Pick<BoardRow, "kind" | "id">;
const refOf = ({ kind, id }: BoardRow): BoardRef => ({ kind, id });

interface ItemBoard {
  readonly supplierMaterialId: number | null;
  readonly stockBoardPartId: number | null;
}
const itemBoard = (ref: BoardRef | null): ItemBoard => ({
  supplierMaterialId: ref?.kind === "supplier" ? ref.id : null,
  stockBoardPartId: ref?.kind === "stock" ? ref.id : null,
});
const hasBoard = (b: ItemBoard) => b.supplierMaterialId !== null || b.stockBoardPartId !== null;
const innerBoardOf = (item: SpecWithoutHistory | null): ItemBoard | null =>
  item && {
    supplierMaterialId: item.innerSupplierMaterialId,
    stockBoardPartId: item.innerStockBoardPartId,
  };

type QuotedBoard = Pick<SpecDraft, "board" | "stockSheet">;
const readBoards = rowsAs(BoardRow);
const readBookSuppliers = rowsOf({
  code: Schema.String,
  supplierCode: Schema.String,
  supplierName: Schema.String,
});
interface BoardList {
  readonly rows: ReadonlyArray<BoardRow>;
  readonly books: ReadonlyMap<string, PricedOn>;
}
const noBoards: BoardList = { rows: [], books: new Map() };
/** Without its case, punctuation or "Ltd", to match a price list's by. */
const plainName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(ltd|limited|inc|corp|co)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
/** The code is null when no supplier on file goes with it. */
interface PricedOn {
  readonly supplier: string;
  readonly supplierCode: string | null;
}
const requirementsText = (doc: unknown): string => {
  const blocks = decodeNoteBlocks(doc);
  if (blocks._tag === "None") return "";
  return blocks.value
    .flatMap((b) => {
      const text = b.text.trim();
      if (b.type === "divider" || text === "") return [];
      if (b.type === "bullet") return [`- ${text}`];
      if (b.type === "todo") return [`[${b.checked ? "x" : " "}] ${text}`];
      return [text];
    })
    .join("\n");
};

/** Same size either way round, to a sixteenth. */
const sameSheet = (row: BoardRow, sheet: NonNullable<QuotedBoard["stockSheet"]>) => {
  const [w, l] = [sixteenths(sheet.w), sixteenths(sheet.l)];
  return (
    (row.deckle16ths === w && row.chop16ths === l) || (row.deckle16ths === l && row.chop16ths === w)
  );
};

/** The pieces a product is made of, each its own item; none for a product made as one. */
const piecesOf = (draft: SpecDraft | null): ReadonlyArray<SpecPieceDraft> =>
  draft?.kit?.pieces ?? [];

/** The die's finished size, and as its trim what it leaves of the sheet. */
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
 * A blank with scores is as long and wide as they add up to, to the 1/16", so a sleeve cut to them
 * fits; one whose size was set by hand on the quote keeps that size, marked Manual.
 */
const layOut = (
  b: Pick<SpecDraft, "blankWidthIn" | "blankLengthIn" | "numberUp"> &
    Partial<Pick<SpecDraft, "blankManual" | "layout" | "scores" | "dieSize">> & {
      readonly orderedSheet?: SpecDraft["orderedSheet"] | undefined;
    },
) => {
  const mill = b.scores ? scoreParts(b.scores.mill) : [];
  const cross = b.scores ? scoreParts(b.scores.cross) : [];
  const placed: SheetPlacement =
    b.layout && b.layout.across * b.layout.along === b.numberUp
      ? b.layout
      : placeOnSheet(
          b.numberUp,
          b.blankWidthIn,
          b.blankLengthIn,
          b.orderedSheet?.widthIn ?? 0,
          b.orderedSheet?.lengthIn ?? 0,
          !b.scores,
        );
  // The spec's blank width is the one across the deckle, as the job sheet multiplies it by the
  // number out deckle.
  const turned = placed.turned && !b.scores;
  const [across, along] = turned
    ? [b.blankLengthIn, b.blankWidthIn]
    : [b.blankWidthIn, b.blankLengthIn];
  const sheetDeckle16ths = sixteenths(b.orderedSheet?.widthIn ?? 0);
  const sheetChop16ths = sixteenths(b.orderedSheet?.lengthIn ?? 0);
  return {
    blankWidth16ths: mill.length && !b.blankManual ? sum(mill) : sixteenths(across),
    blankLength16ths: cross.length && !b.blankManual ? sum(cross) : sixteenths(along),
    ...(b.blankManual && { blankManual: true }),
    ...(b.scores && { millScores16ths: mill, crossScores16ths: cross }),
    ...(b.scores?.manual && {
      scoresManual: true,
      crossReverseScores: (b.scores.reverse ?? []).filter((l) => l >= 1 && l < cross.length),
    }),
    numberOutDeckle: placed.across,
    numberOutChop: placed.along,
    ...(sheetDeckle16ths > 0 &&
      sheetChop16ths > 0 && {
        sheetDeckle16ths,
        sheetChop16ths,
        sheetCustom: b.orderedSheet?.custom ?? true,
      }),
    ...dieSizeOf(b.dieSize, sheetDeckle16ths, sheetChop16ths),
  };
};

/** A partition's short pieces: the item's component 2. */
const secondComponentOf = (second: SpecDraft["second"]) => {
  if (!second) return {};
  const laid = layOut({ ...second, numberUp: atLeastOne(second.numberUp) });
  return {
    blank2Width16ths: laid.blankWidth16ths,
    blank2Length16ths: laid.blankLength16ths,
    numberOutDeckle2: Math.max(1, laid.numberOutDeckle),
    numberOutChop2: Math.max(1, laid.numberOutChop),
    ...(laid.sheetDeckle16ths !== undefined &&
      laid.sheetChop16ths !== undefined && {
        sheet2Deckle16ths: laid.sheetDeckle16ths,
        sheet2Chop16ths: laid.sheetChop16ths,
      }),
    pieces2PerUnit: atLeastOne(second.piecesPerUnit),
  };
};

/**
 * The size typed on the quote's pallet, else the one its pallet charge names, else the one the
 * engine laid the load on.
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

/** Those whose content type is not `image/…`. */
const DRAWING_TYPES = ["ai", "eps", "ard", "cf2"]
  .flatMap((ext) => ATTACHMENT_FILE_TYPES[ext]?.contentType ?? [])
  .map((type) => `'${type}'`)
  .join(", ");

/**
 * For everyone who sees the item. Anything nobody marked as a drawing may be the customer's PO or
 * letter.
 */
const DRAWING_FILE = `(a.drawing IS NOT NULL OR a.content_type LIKE 'image/%'
  OR a.content_type IN (${DRAWING_TYPES}))`;

const outsideNotes = (work: NonNullable<SpecDraft["outsideWork"]>): ReadonlyArray<string> => {
  const named = (heading: string, kind: (typeof work)[number]["kind"]) => {
    const labels = work
      .filter((w) => w.kind === kind)
      .map((w) => withoutMoney(w.label))
      .filter((label) => label !== "");
    return labels.length > 0 && `${heading}: ${labels.join(", ")}`;
  };
  return linesOf(
    named("Outside work", "outside"),
    named("Bought-in parts", "bought_in"),
    named("Extras", "extra"),
  );
};

const typedBoard = (
  picked: ItemBoard,
  board: BoardSpec | null,
  name: string | null | undefined,
) => {
  const said = withoutMoney(name ?? "");
  return (
    board === null &&
    said !== "" &&
    !/^(Board line \d+|Blank|Stock sheet)$/.test(said) &&
    !hasBoard(picked) &&
    `Board as quoted: ${said} (not picked from the board list)`
  );
};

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
interface Analysis {
  readonly draft: SpecDraft | null;
  readonly column: CalcColumn | undefined;
  readonly run: QuoteRun;
  readonly known: ReadonlySet<string>;
  readonly picked: ReadonlyMap<string, string>;
}
const readToday = rowsOf({ day: Schema.String });
const readAccountCurrency = rowsOf({ currencyCode: Schema.String });
const readAddresses = rowsOf({ id: Schema.Int, onFile: Schema.Int, usual: Schema.Boolean });
const readCodes = rowsOf({ code: Schema.String, description: Schema.String });
const OldComponent = Schema.Struct({
  seq: Schema.Int,
  specNo: Schema.NullOr(Schema.String),
  notes: Schema.String,
  /** Blank unless an earlier quote made the piece. */
  altRef: Schema.String,
});
/** How a piece names the quote that made it: "Quote CPP1001, long piece". */
const PIECE_REF = /^Quote [^,]+, ./;
const readOldComponents = rowsAs(OldComponent);
const readJobs = rowsOf({ woNo: Schema.Int });

export interface RebuiltItem {
  /** The version the quote was filled in from. */
  readonly old: SpecWithoutHistory;
  readonly keepPrices: boolean;
  /** What else stays the item's by choice. */
  readonly keep: ReadonlyArray<RebuildKeep>;
  readonly keepSteps: ReadonlyArray<string>;
}

export interface ConvertedItem {
  readonly specNo: string;
  readonly versionNo: number;
  readonly pieces: ReadonlyArray<{ readonly specNo: string; readonly versionNo: number }>;
  readonly orderNo: number | null;
}

/** Quote types whose size is the flat blank's: the item's finished size is not on them. */
const FLAT_TYPES: ReadonlyArray<QuoteTypeId> = ["diecut", "specialty"];

/**
 * Turns a won (or approved) quote into an item, and optionally a sales order for one of its breaks.
 * What goes where: docs/quoting.md, "Convert" and "Kits and pieces"; its files:
 * docs/attachments.md, "A quote's files on its item".
 */
export class ConvertQuote extends Context.Service<ConvertQuote>()("rl-one/quoting/ConvertQuote", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const quotes = yield* QuoteRepo;
    const engines = yield* QuoteEngines;
    const specs = yield* SpecRepo;
    const orders = yield* SalesOrderRepo;
    const kits = yield* KitRepo;
    const boardBuying = yield* BoardPurchasing;
    const decisions = yield* BoardDecisions;

    const activeCodes = (kind: string) =>
      sql`
          SELECT code, description FROM reference_codes
          WHERE kind = ${kind} AND active ORDER BY sort_order, code
        `.pipe(readCodes);

    const analyse = Effect.fn("ConvertQuote.analyse")(function* (
      quoteType: QuoteTypeId,
      inputs: unknown,
      results: CalcResult,
      seq: number,
      ctx: QuotingContext,
      machines: ConvertQuoteInput["machines"] = undefined,
      active?: ReadonlySet<string>,
    ) {
      const column = results.columns[seq - 1];
      const run = engines.run(quoteType, inputs, ctx);
      const known = active ?? (yield* activeMachines(sql));
      const picked = yield* pickedMachines(machines, known);
      const drafted = column ? engines.toSpec(quoteType, run.inputs, column, ctx) : null;
      const draft = drafted && withMachines(drafted, known, picked);
      return { draft, column, run, known, picked } satisfies Analysis;
    });

    const loadBoards = Effect.fn("ConvertQuote.loadBoards")(function* () {
      const [rows, books] = yield* atOnce([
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
      `.pipe(readBoards),
        sql`
        SELECT b.code, su.code AS "supplierCode", su.name AS "supplierName"
        FROM board_price_books b JOIN suppliers su ON su.code = b.supplier_code
      `.pipe(readBookSuppliers),
      ]);
      return {
        rows,
        books: new Map(
          books.map((b) => [b.code, { supplier: b.supplierName, supplierCode: b.supplierCode }]),
        ),
      };
    });

    /** Null for none. A book that names no supplier is taken for the supplier of its own name. */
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
      const linked = board.custom || from.bookCode === null ? undefined : books.get(from.bookCode);
      if (linked !== undefined) return linked;
      const named = plainName(from.supplier);
      const found = rows.find(
        (r) => named !== "" && r.supplierName !== null && plainName(r.supplierName) === named,
      );
      return {
        supplier: found?.supplierName ?? from.supplier,
        supplierCode: found?.supplierCode ?? null,
      };
    };

    const matcherFor = (board: BoardSpec | null) => {
      const query = board === null ? null : stockBoardQuery(board);
      return (r: BoardRow) => {
        if (query === null) return false;
        const grade = parseStockGrade(r.grade, r.fluteCode);
        return grade !== null && stockBoardMatches(query, grade);
      };
    };

    /**
     * A stock sheet of the quoted size when RL One stocks it in that grade; else the grade from the
     * supplier it was priced on, else from anyone. An item being rebuilt keeps its `own` while the
     * quote is of it.
     */
    const suggestFor = (
      list: BoardList,
      quoted: QuotedBoard | null | undefined,
      priced: PricedAt,
      own: ItemBoard | null = null,
    ): BoardRef | null => {
      const { rows } = list;
      const mine =
        own === null
          ? undefined
          : rows.find(
              (r) => r.id === (r.kind === "stock" ? own.stockBoardPartId : own.supplierMaterialId),
            );
      if (!quoted?.board) return mine ? refOf(mine) : null;
      const { board, stockSheet } = quoted;
      const matches = matcherFor(board);
      const kept = mine !== undefined && matches(mine) ? mine : undefined;
      const stock = stockSheet
        ? kept?.kind === "stock" && sameSheet(kept, stockSheet)
          ? kept
          : rows.find((r) => r.kind === "stock" && matches(r) && sameSheet(r, stockSheet))
        : undefined;
      const from = pricedOn(list, board, priced);
      const supplier = rows.filter((r) => r.kind === "supplier" && matches(r));
      const pick =
        stock ??
        supplier.find((r) => r.id === kept?.id && kept.kind === "supplier") ??
        supplier.find((r) => from?.supplierCode != null && r.supplierCode === from.supplierCode) ??
        supplier[0];
      return pick ? refOf(pick) : null;
    };

    const boardChoices = (
      list: BoardList,
      quoted: QuotedBoard | null,
      priced: PricedAt,
      columns: ReadonlyArray<{ readonly seq: number; readonly priced: PricedAt }>,
      own: ItemBoard | null = null,
    ) => {
      const board = quoted?.board ?? null;
      return {
        matchingBoards: list.rows.filter(matcherFor(board)).map(refOf),
        suggestedBoard: suggestFor(list, quoted, priced, own),
        pricedBy: columns.flatMap(({ seq, priced }) => {
          const from = board && pricedOn(list, board, priced);
          return from
            ? [{ seq, ...from, suggestedBoard: suggestFor(list, quoted, priced, own) }]
            : [];
        }),
      };
    };

    /** Roll stock that has no roll grade: a supplier's first. */
    const listedRollStock = (rows: ReadonlyArray<BoardRow>, quoted: string) => {
      const listed = rows.filter((r) => isRollStock(r.grade, quoted));
      const pick = listed.find((r) => r.kind === "supplier") ?? listed[0];
      return pick ? refOf(pick) : null;
    };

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
            ...r,
            sheetW: r.deckle16ths === null ? null : r.deckle16ths / 16,
            sheetL: r.chop16ths === null ? null : r.chop16ths / 16,
            matches: matches(r),
          }),
      );
      const suggested =
        quoted === undefined
          ? suggestFor(list, draft, priced, old)
          : roll === null
            ? listedRollStock(rows, quoted)
            : roll.supplierMaterialId === null
              ? null
              : { kind: "supplier" as const, id: roll.supplierMaterialId };
      const rollGrade =
        quoted === undefined
          ? null
          : {
              quoted,
              code: roll?.code ?? null,
              supplierCode: roll?.supplierCode ?? null,
              adds: roll?.canAdd ?? false,
            };
      return {
        boards: boards.sort((a, b) => Number(b.matches) - Number(a.matches)),
        suggested,
        list,
        rollGrade,
      };
    });

    const styleFor = Effect.fn("ConvertQuote.styleFor")(function* (
      quoteType: QuoteTypeId,
      draft: SpecDraft | null,
      old: SpecWithoutHistory | null,
      onFile?: Effect.Success<ReturnType<typeof readStyles>>,
    ) {
      if (!draft?.style && old === null) return null;
      const { styles, flutes } = onFile ?? (yield* readStyles(sql));
      const board = draft?.board ?? draft?.suppliedBoard;
      // A board with no flute picked prices in the wall's default, so that is what it is made in.
      const flute = board ? (board.flute ?? DEFAULT_BOARD_FLUTE[board.wall]) : null;
      const material = draft?.rollGrade ?? draft?.boardLabel ?? null;
      const its = old && styles.find((st) => st.id === old.styleId);
      if (old && its) {
        const asItIs =
          quoteType ===
          rebuildTypeOf(
            {
              ...old,
              partition: old.partitionPieces,
              styleNo: its.styleNo,
              styleText: its.description,
              blankLayout: its.blankLayout,
            },
            null,
          );
        const kept = keptStyle(styles, flutes, its, draft?.style, flute, asItIs, material);
        if (kept !== null) return kept;
      }
      return draft?.style ? chooseStyle(styles, flutes, draft.style, flute, material) : null;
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
      const quote = { ...saved, ...(other && { inputs: other.inputs, results: other.results }) };
      const results = storedResult(quote.results);
      const first = quote.breaks.find((b) => b.quantity > 0) ?? quote.breaks[0];
      const a = yield* analyse(quoteType, quote.inputs, results, first?.seq ?? 1, ctx).pipe(
        Effect.orDie,
      );
      const { ratesKey } = engines.engine(quoteType);
      const steps = (route: ReadonlyArray<SpecRouteDraft>) =>
        conversionSteps(ratesKey, route, a.known);
      const priced = pricedAt(ctx, a.column);
      const old = saved.rebuild
        ? yield* specs.getWithoutHistory(saved.rebuild).pipe(Effect.orDie)
        : null;
      const [{ boards, suggested, list, rollGrade }, style, palletTypes] = yield* atOnce([
        boardsFor(a.draft, priced, old),
        styleFor(quoteType, a.draft, old),
        activeCodes("pallet_type"),
      ]);
      const perBreak = quote.breaks.flatMap(({ seq }) => {
        const column = results.columns[seq - 1];
        return column ? [{ seq, priced: pricedAt(ctx, column) }] : [];
      });
      const palletSize = palletSizeOf(a.run, quote.copy.palletSize);
      const inner = a.draft?.innerBoard;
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
          rollGrade === null ? boardChoices(list, a.draft, priced, perBreak, old).pricedBy : [],
        style: a.draft?.style ?? "",
        suggestedStyle: style && Struct.omit(style, ["copyOf"]),
        palletQty: Math.max(0, Math.round(a.draft?.palletQty ?? 0)),
        palletSize,
        suggestedPalletType: palletTypeOfSize(palletSize, palletTypes),
        chargedTooling: chargedTooling(quoteType, a.run.inputs, results.oneTime),
        unconfirmedCharges: results.oneTime
          .filter((c) => c.toConfirm)
          .map(({ key, label }) => ({ key, label })),
        dieRef: a.draft?.dieRef ?? "",
        dieCut: a.draft?.dieCut ?? false,
        colours: a.draft?.printed ? Math.max(0, Math.round(a.draft.colours)) : 0,
        inkNames: (a.draft?.inks ?? []).map(inkName),
        steps: steps(a.draft?.route ?? []),
        kit: quoteType === "kitting",
        pieces: piecesOf(a.draft).map(
          (p) =>
            new ConversionPiece({
              key: p.key,
              label: p.label,
              perUnit: p.perUnit,
              blankW: p.blankWidthIn,
              blankL: p.blankLengthIn,
              boardLabel: p.boardLabel,
              boardRequired: p.board !== null,
              board: p.board,
              ...boardChoices(list, p, priced, perBreak),
              steps: steps(p.route),
            }),
        ),
        innerBoard: inner
          ? new ConversionInnerBoard({
              boardLabel: inner.boardLabel,
              board: inner.board,
              ...boardChoices(list, inner, priced, perBreak, innerBoardOf(old)),
            })
          : null,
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
     * The quote's files on the item too, sharing their stored content. What may be the customer's
     * PO or letter goes as an original quote file, which the shop floor never sees.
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
        `;

    /** Its source, who checked it and its letter's prices (docs/quote-import.md). */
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
    });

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
        `.pipe(readOldComponents);
      const made = rows.filter((r) => r.specNo !== null && PIECE_REF.test(r.altRef));
      return { made, others: rows.filter((r) => !made.includes(r)).map((r) => r.seq) };
    });

    const place = Effect.fn("ConvertQuote.place")(
      function* (input: ConvertQuoteInput, rebuilt: RebuiltItem | null) {
        const { boughtIn, order } = input;
        const made = boughtIn === undefined;
        const old = rebuilt?.old ?? null;
        const priced = rebuilt?.keepPrices ? rebuilt.old : null;
        const done = rebuilt === null ? "converted" : "applied to the item";
        if (order !== undefined) {
          yield* holdNumbers(
            sql,
            ...(order.addToOrderNo === undefined ? (["sales_order"] as const) : []),
            "job",
          );
        }
        const saved = yield* quotes.lock(input.quoteNo);
        const quoteType = saved.row.quoteType as QuoteTypeId;
        const wantsOther = input.otherPrice ?? saved.row.copyPrices === "other";
        const other = wantsOther
          ? soldTheOtherWay(
              { ...saved.row, quoteType, breaks: saved.breaks },
              yield* quotes.context(saved.row),
            )
          : null;
        if (other === null && input.otherPrice === true) {
          return yield* invalid("The quote has no second price to sell");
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
        const refuse = (message: string) => invalidState("Quote", row.reference, message);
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
        if (locked.needsApproval && priced === null) {
          return yield* refuse(
            rebuilt === null
              ? "The quote needs approval before it is converted"
              : "The quote's prices need approval before the item takes them. Submit it for approval from its status, or keep the item's prices",
          );
        }
        if (input.supplierMaterialId !== undefined && input.stockBoardPartId !== undefined) {
          return yield* invalid("Pick one board: a supplier's grade or a stock board, not both");
        }
        const extraComponents = input.components ?? [];
        if (extraComponents.length > 0 && quoteType !== "kitting") {
          return yield* invalid("Only a kitted quote takes components: list them on the item page");
        }
        if (extraComponents.length > 0 && !made) {
          return yield* invalid("A bought-in kit is bought whole and takes no components");
        }
        if (
          quoteType === "kitting" &&
          made &&
          order !== undefined &&
          extraComponents.length === 0
        ) {
          return yield* invalid(
            "List the kit's components to order it: the items and bought-in parts that go into one kit",
          );
        }

        // Each unit price is raised once, as a requote with the increase raises it.
        const since = input.withIncrease
          ? yield* customerIncreasesSince(sql, row.customerCode, row.quoteDate)
          : null;
        if (input.withIncrease && since === null) {
          return yield* refuse(
            "No customer price increase has taken effect since this quote's date",
          );
        }
        const raised = (unitPrice: number) => {
          const price = Math.max(0, unitPrice);
          return since === null ? price : roundUnitPrice(price * since.factor);
        };

        // A price an approver did not approve is not the customer's to order.
        const refused = priced === null ? refusedQuantities(locked) : [];
        const offered = locked.breaks.filter(
          (b) => !refused.some((q) => sameQuantity(q, b.quantity)),
        );
        const asked = [...(input.breakSeqs ?? []), ...(order ? [order.breakSeq] : [])];
        const barred = locked.breaks.find((b) => asked.includes(b.seq) && !offered.includes(b));
        if (barred) {
          return yield* refuse(
            `The price at ${intText(barred.quantity)} was not approved; convert the others, or have it approved first`,
          );
        }

        const bySeq = new Map(offered.map((b) => [b.seq, b]));
        const seqs = input.breakSeqs ?? offered.map((b) => b.seq);
        const chosen: Array<(typeof offered)[number]> = [];
        for (const seq of new Set(seqs)) {
          const b = bySeq.get(seq);
          if (!b) return yield* invalid(`The quote has no break ${seq}`);
          chosen.push(b);
        }
        chosen.sort((a, b) => a.quantity - b.quantity);
        if (chosen.length === 0) return yield* invalid("The quote has no priced breaks");
        if (chosen.length > MAX_SPEC_BREAKS && priced === null) {
          return yield* invalid(
            `An item holds at most ${MAX_SPEC_BREAKS} quantity breaks; choose which to carry`,
          );
        }
        // Read together: each alone is a trip to the database.
        const [ctx, active, boardList, stylesOnFile, stripping, palletTypes, [address]] =
          yield* atOnce([
            quotes.context(row),
            activeMachines(sql),
            made ? loadBoards() : Effect.succeed(noBoards),
            readStyles(sql),
            strippingOperation(sql),
            activeCodes("pallet_type"),
            sql`
              SELECT id, count(*) OVER ()::int AS "onFile",
                     (is_default OR (id = ${row.shipToAddressId}) IS TRUE) AS usual
              FROM delivery_addresses
              WHERE customer_code = ${row.customerCode} AND active
              ORDER BY (id = ${row.shipToAddressId}) IS TRUE DESC, is_default DESC, number LIMIT 1
            `.pipe(readAddresses),
          ]);
        // The company's, or a custom quote's when that is higher. A break the quote sold for less
        // keeps what it came to, so an order at the quoted price is never below its own minimum.
        const minimumOrder = Math.max(
          ctx.settings.minBreakValue,
          quoteType === "custom" ? customRates(ctx).minOrderCharge : 0,
        );
        const qtyBreaks: Array<SpecQtyBreakInput> = [];
        for (const b of chosen) {
          const quantity = Math.round(b.quantity);
          if (quantity <= 0 || qtyBreaks.some((q) => q.quantity === quantity)) {
            return yield* invalid(
              `Break ${b.seq} (${b.quantity}) cannot be an item quantity break`,
            );
          }
          const priceEach = r4(raised(b.unitPrice));
          const minOrderValue = r2(Math.min(minimumOrder, quantity * priceEach));
          qtyBreaks.push({
            quantity,
            totalCostPer1000: r4(Math.max(0, b.unitCost) * 1000),
            priceEach,
            priceFixed: true,
            ...(minOrderValue > 0 && { minOrderValue }),
          });
        }
        const orderBreak = order && bySeq.get(order.breakSeq);
        if (order !== undefined && orderBreak === undefined) {
          return yield* invalid(`The quote has no break ${order.breakSeq} to order`);
        }
        const orderQty = orderBreak && (order?.quantity ?? Math.round(orderBreak.quantity));
        if (orderBreak !== undefined && orderQty !== undefined && orderQty <= 0) {
          return yield* invalid(
            `Break ${orderBreak.seq} (${orderBreak.quantity}) has no order quantity`,
          );
        }
        // As order entry prices it (docs/sales.md): a quantity between breaks takes the break below
        // only when whoever converts chose it (`priceBreakSeq`), never the break picked above it.
        const quoted = orderQty === undefined ? null : quotedPriceFor(offered, orderQty);
        const priceBreak = quoted?.exact ?? quoted?.below;
        if (orderQty !== undefined && priceBreak === undefined) {
          const smallest = Math.min(
            ...offered.filter((b) => b.quantity > 0).map((b) => b.quantity),
          );
          return yield* invalid(
            `The quote has no price for ${orderQty}: its smallest break is ${smallest}. Order at least ${smallest}, or requote for this quantity`,
          );
        }
        if (
          order !== undefined &&
          priceBreak !== undefined &&
          (order.priceBreakSeq ?? quoted?.exact?.seq) !== priceBreak.seq
        ) {
          return yield* invalid(
            `The quote has no price for ${orderQty}: use its price for ${Math.round(priceBreak.quantity)}, or requote for this quantity`,
          );
        }
        const used = [...new Set([...chosen, ...(priceBreak ? [priceBreak] : [])])];
        const unpriced = unpricedBoardMessage(
          row.results,
          used.map((b) => b.quantity),
        );
        if (unpriced !== null && priced === null) {
          // A typed price was checked and agreed though no cost is behind it (an old quote read
          // from its letter), or an approver approved it knowing that. One RL One worked out and
          // nobody looked at can't be kept.
          const typed =
            row.approvedWithoutCost || unpricedBreaks(row.results, used).every((b) => b.typed);
          if (!typed || (made && input.acceptNoCost !== true)) {
            return yield* refuse(`${unpriced} The quote cannot be ${done} until then.`);
          }
        }
        const unsized = missingQuoteSize(quoteType, row.inputs);
        if (unsized !== null) {
          return yield* refuse(
            `${unsized}. Enter it (requote it, if it was sent) before it is ${done}.`,
          );
        }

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
        if (made) {
          // The quantity being made alone: a die only a bigger run is made with cuts none of it.
          yield* askFirst([
            ...run.result.warnings.filter((w) => isOldBlank(w) || isSheetTooSmall(w)),
            ...(run.result.overLayout ?? [])
              .filter((o) => o.quantities === undefined || o.quantities.includes(main.quantity))
              .map(overLayoutDoubt),
          ]);
        }
        const routeDrafts = draft?.route ?? [];
        const oneTime = oneTimeForQty(results.oneTime, column?.qty);
        const boardLabel = draft?.boardLabel ?? run.description.boardLabel;
        const pieces = made ? piecesOf(draft) : [];
        const kitPieces = pieces.length > 0;
        const whole = kitPieces ? null : draft;

        const { rows } = boardList;
        const topChoice =
          input.supplierMaterialId === undefined && input.stockBoardPartId === undefined
            ? undefined
            : input;
        const pickBoard = Effect.fn("ConvertQuote.pickBoard")(function* (
          choice: Partial<ItemBoard> | null | undefined,
          quoted: QuotedBoard | null,
          what: string,
          label: string | null,
          own: ItemBoard | null = null,
        ) {
          const asked: ItemBoard = {
            supplierMaterialId: choice?.supplierMaterialId ?? null,
            stockBoardPartId: choice?.stockBoardPartId ?? null,
          };
          if (asked.supplierMaterialId !== null && asked.stockBoardPartId !== null) {
            return yield* invalid(
              `Pick one board${what}: a supplier's grade or a stock board, not both`,
            );
          }
          const suggested = hasBoard(asked)
            ? null
            : suggestFor(boardList, quoted, pricedAt(ctx, column), own);
          if (!hasBoard(asked) && suggested === null && quoted?.board) {
            return yield* invalid(
              `Pick the board to buy${what}: no active RL One board grade matches ${
                label || "the quote's board"
              }. Pick another board, or have it added to the board list first (Setup › Board grades)`,
            );
          }
          const picked = suggested === null ? asked : itemBoard(suggested);
          const { supplierMaterialId } = picked;
          if (
            supplierMaterialId !== null &&
            !rows.some((r) => r.kind === "supplier" && r.id === supplierMaterialId)
          ) {
            const onFile = yield* sql`
                SELECT 1 FROM supplier_materials sm
                JOIN materials m ON m.id = sm.material_id
                WHERE sm.id = ${supplierMaterialId} AND sm.active AND m.active
              `;
            if (onFile.length === 0) {
              return yield* invalid(
                `Supplier board ${supplierMaterialId} is not an active board grade`,
              );
            }
          }
          return picked;
        });
        const quotedMsf = column?.msf ?? 0;
        /**
         * The one typed on the quote, or its board's with the liners it priced upgraded
         * (docs/quoting.md, "Liner upgrades"). None when the grade has the same one already, on
         * another board picked, or on a stock sheet.
         */
        const combinationFor = Effect.fn("ConvertQuote.combinationFor")(function* (
          board: BoardSpec | null | undefined,
          picked: ItemBoard,
        ) {
          if (!board || !hasBoard(picked)) return undefined;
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
            `;
          const grades = isBoardCombination(material?.combination) ? material.combination : null;
          const quoted =
            board.combination ?? (make ? combinationOfMake(make, board.flute, grades) : undefined);
          return quoted === undefined || (grades && sameCombination(grades, quoted))
            ? undefined
            : quoted;
        });
        // A job cut from a roll takes its roll grade, else the roll stock on the board list under
        // its own name.
        const rolled = topChoice === undefined ? draft?.rollGrade : undefined;
        const rollGrade = rolled === undefined ? null : yield* rollGradeNamed(sql, rolled);
        const listed =
          rollGrade === null && rolled !== undefined ? listedRollStock(rows, rolled) : null;
        const mainBoard =
          !made || kitPieces
            ? itemBoard(null)
            : rollGrade !== null
              ? {
                  ...itemBoard(null),
                  supplierMaterialId: yield* supplierMaterialOf(sql, rollGrade),
                }
              : yield* pickBoard(
                  listed === null ? topChoice : itemBoard(listed),
                  draft,
                  "",
                  boardLabel,
                  old,
                );
        const inner = made ? whole?.innerBoard : undefined;
        const innerBoard = inner
          ? yield* pickBoard(
              input.innerBoard,
              inner,
              " for the inner sleeve",
              inner.boardLabel,
              innerBoardOf(old),
            )
          : itemBoard(null);
        const pieceBoards: Array<ItemBoard> = [];
        for (const [i, p] of pieces.entries()) {
          pieceBoards.push(
            yield* pickBoard(
              input.pieceBoards?.[i] ?? topChoice,
              p,
              ` for the ${p.label.toLowerCase()}`,
              p.boardLabel,
            ),
          );
        }
        const quotedStyle =
          input.styleId === undefined ? yield* styleFor(quoteType, draft, old, stylesOnFile) : null;
        const styleId =
          input.styleId ??
          (quotedStyle === null ? null : yield* ensureStyle(sql, quotedStyle, stylesOnFile.flutes));

        // As picked, else the quote's Ship to, else the customer's default address, else the only
        // one they have. With several to choose from, nobody guesses.
        let deliveryAddressId: number | null = input.deliveryAddressId ?? null;
        if (input.deliveryAddressId === undefined && old !== null) {
          deliveryAddressId = row.shipToAddressId ?? old.deliveryAddressId;
        } else if (input.deliveryAddressId === undefined) {
          const known = address !== undefined && (address.usual || address.onFile === 1);
          if (address !== undefined && !known && order && order.addToOrderNo === undefined) {
            return yield* invalid(
              `The customer has ${address.onFile} delivery addresses and none is their default: pick where the order ships`,
            );
          }
          deliveryAddressId = known ? address.id : null;
        }

        // The steps on an active RL One machine; the rest go to the job notes. A kit of pieces
        // keeps the unit's own steps (assembly); each piece takes the steps that cut it.
        const quotedWork = (draft?.outsideWork ?? []).flatMap((w) => w.step ?? []);
        const processes = new Set(
          quotedWork.length > 0 || routeDrafts.some((r) => r.outsideProcessCode)
            ? (yield* activeCodes("outside_process")).map((p) => p.code)
            : [],
        );
        const outsideWork = made ? quotedWork.filter((w) => processes.has(w.process)) : [];
        const routeOf = (drafts: ReadonlyArray<SpecRouteDraft>, numberUp: number) =>
          drafts.flatMap((r) =>
            isRouted(r, known)
              ? [{ label: r.label, op: routeOpOf(r, numberUp, processes, stripping) }]
              : [],
          );
        const runsOf = (drafts: ReadonlyArray<SpecRouteDraft>) => {
          const steps = drafts.flatMap((r) => (isRouted(r, known) && !r.piece ? [r] : []));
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
        const numberUp = Number.isFinite(draft?.numberUp) ? atLeastOne(draft!.numberUp) : 1;
        const unitRoute = kitPieces ? (draft?.kit?.route ?? []) : routeDrafts;
        const route: ReadonlyArray<SpecRouteOpInput> = made
          ? yield* withOutsideSteps(sql, routeOf(unitRoute, numberUp), outsideWork)
          : [];
        const unrouted = made ? routeDrafts.filter((r) => !isRouted(r, known)) : [];
        const onPieces = new Set(pieces.flatMap((p) => p.route.map((r) => r.label)));
        const unitUnrouted = unrouted.map((r) => r.label).filter((label) => !onPieces.has(label));

        const confirmed = input.confirmedCharges ?? {};
        /** A charge quoted "to be confirmed" is billed only once someone prices it. */
        const chargeFor = (c: (typeof oneTime)[number]) =>
          c.toConfirm ? (confirmed[c.key] ?? 0) : c.amount;
        const unconfirmed = oneTime.filter((c) => c.toConfirm && !(chargeFor(c) > 0));
        const otherDies = results.oneTime.filter((c) => !oneTime.includes(c));
        const sheets = draft?.sheets.length ? draft.sheets : (column?.orderSheets ?? []);
        const worked =
          draft?.description ||
          [run.description.title, boardLabel].filter((s) => !!s).join(" · ") ||
          row.description;
        const description = convertedDescription(row.title, worked, run.description);
        const labelsOf = (named: ReadonlyArray<{ readonly label: string }>) =>
          named.map((n) => n.label).join(", ");
        // Job notes, printed on every docket, get only what the floor must do that the item and its
        // route cannot show; what the quote worked out is for the office.
        const internalNotes = linesOf(
          `From quote ${row.reference}${row.title ? `: ${row.title}` : ""}`,
          !made &&
            (boughtIn === "supplier_despatch"
              ? "Bought in: the supplier ships it to the customer"
              : "Bought in: received into stock, then shipped"),
          since !== null &&
            `Prices raised ${r2(since.pct)}% from the quote's, for the price increases since ${row.quoteDate}: ${since.increases
              .map((i) => `${i.name} (${i.effectiveDate})`)
              .join(", ")}`,
          !!draft?.style && `Style: ${draft.style}`,
          !!boardLabel && `Board: ${boardLabel}`,
          !!draft?.printed && `Print: ${jobPrintText(draft.colours, draft.inks)}`,
          kitPieces &&
            `Made as a kit of its pieces, each on its own job: ${pieces
              .map((p) => `${p.label} × ${p.perUnit}`)
              .join(", ")}`,
          draft?.jobNotes ?? [],
          sheets.length > 0 &&
            made && [
              `Sheets to order for ${intText(column?.qty ?? main.quantity)}:`,
              ...sheets.map(
                (s) =>
                  `- ${s.label ? `${s.label}: ` : ""}${sheetText(s)}${
                    s.boardLabel ? ` · ${s.boardLabel}` : ""
                  }${s.scores ? ` · scores ${s.scores}` : ""}`,
              ),
            ],
          unconfirmed.length > 0 &&
            `Quoted to be confirmed, not charged yet: ${labelsOf(unconfirmed)}`,
          otherDies.length > 0 && `Quoted for other quantities only: ${labelsOf(otherDies)}`,
          !!results.otherPrice &&
            `Also quoted ${results.otherPrice.label.toLowerCase()}: this item is ${results.otherPrice.ownLabel.toLowerCase()}`,
          row.internalNotes.trim() !== "" && ["Quote notes:", row.internalNotes.trim()],
          unroutedTimes(
            unrouted.map(
              (r) =>
                `${r.label}${r.machineCode ? ` (machine ${r.machineCode} not in RL One)` : ""}: ` +
                `set-up ${Math.round(r.setupMinutes)} min, ${intText(r.runPerHour)} ${r.basis}/h, ` +
                `${r.operators} operator${r.operators === 1 ? "" : "s"}`,
            ),
          ),
          worked !== "" && description !== worked && `Quoted as: ${worked}`,
        );
        const printed = draft?.printed ?? false;
        const colourCount = printed ? Math.min(MAX_PRINT_COLOURS, atLeastOne(draft!.colours)) : 0;
        const dieRef = (input.dieRef ?? draft?.dieRef ?? "").trim();
        // A Join the item's closure does not say goes in the job notes, where the floor reads it.
        const join = row.join.trim();
        const joined = closureOfJoin(join);
        const closure = draft?.closure ?? joined ?? undefined;
        const joinNote = join !== "" && (joined === null || joined !== closure) ? join : null;
        // Breaks and price lists hold a price per piece whatever the unit.
        const perThousand =
          row.priceUnit === "per_m" && (yield* activeCodes("unit")).some((u) => u.code === "THO");
        const palletTypeCode =
          input.palletTypeCode !== undefined
            ? input.palletTypeCode
            : (old?.palletTypeCode ??
              palletTypeOfSize(palletSizeOf(run, row.palletSize), palletTypes));

        const blank = kitPieces
          ? null
          : layOut({
              blankWidthIn: 0,
              blankLengthIn: 0,
              ...draft,
              numberUp,
              orderedSheet:
                draft?.orderedSheet ??
                (draft?.sheets[0] && Math.round(draft.sheets[0].up) === numberUp
                  ? {
                      widthIn: draft.sheets[0].sheetW,
                      lengthIn: draft.sheets[0].sheetL,
                      custom: true,
                    }
                  : undefined),
            });
        const instructions = row.specialInstructions.trim();
        const glueFlap16ths = sixteenths(whole?.glueFlapIn ?? 0);
        const boardCombination = yield* combinationFor(draft?.board, mainBoard);
        // An item keeps one combination of its own, its outer board's: a sleeve whose liners were
        // upgraded is spelled out for the floor and whoever buys it.
        const sleeve =
          inner && innerBoard.stockBoardPartId === null
            ? ctx.board.resolve(inner.board, quotedMsf).make
            : undefined;
        const design: SpecDesignPatch = {
          description,
          // The copy's "Your ref".
          ...(row.yourRef.trim() !== "" && { customerRef: row.yourRef.trim() }),
          altRef: `Quote ${row.reference}`,
          contactId: row.contactId,
          styleId,
          deliveryAddressId,
          length16ths: sixteenths(draft?.lengthIn ?? run.description.dims?.length ?? 0),
          width16ths: sixteenths(draft?.widthIn ?? run.description.dims?.width ?? 0),
          depth16ths: sixteenths(draft?.depthIn ?? run.description.dims?.depth ?? 0),
          ...(blank ?? { blankWidth16ths: 0, blankLength16ths: 0 }),
          // Its long pieces are the blank, its short ones component 2 when they are cut separately
          // (Trello card 121).
          ...(whole?.piecesPerUnit &&
            whole.piecesPerUnit > 0 && { piecesPerUnit: Math.round(whole.piecesPerUnit) }),
          ...secondComponentOf(whole?.second),
          ...(whole?.partition && { partitionPieces: whole.partition }),
          ...(glueFlap16ths > 0 && { glueFlap16ths }),
          dieCut: (kitPieces ? draft?.kit?.dieCut : draft?.dieCut) ?? false,
          // A die that cuts whole pieces out of a trimmed sheet is a full die cut.
          ...(blank && "dieWidth16ths" in blank && { dieCutType: "full" as const }),
          dieRef: kitPieces && !draft?.kit?.dieCut ? "" : dieRef,
          ...(draft?.joint && { joint: draft.joint }),
          ...(closure && { closure }),
          ...(draft?.handHoles && { handHoles: draft.handHoles }),
          ...(perThousand && { priceUnitCode: "THO" }),
          ...mainBoard,
          ...(boardCombination && { boardCombination }),
          printed,
          printMethod: printed ? (draft?.printMethod ?? null) : null,
          colours: itemColours(colourCount, draft?.inks),
          palletTypeCode,
          palletQty: input.palletQty ?? Math.max(0, Math.round(draft?.palletQty ?? 0)),
          ...(draft?.bundleQty &&
            draft.bundleQty > 0 && { bundled: true, bundleQty: Math.round(draft.bundleQty) }),
          boughtIn: !made,
          boughtInType: boughtIn ?? null,
          ...(whole?.innerSleeve && {
            innerSleeve: true,
            innerSupplierMaterialId: innerBoard.supplierMaterialId,
            innerStockBoardPartId: innerBoard.stockBoardPartId,
            ...innerSizeOf(whole.innerSize),
            ...(whole.innerPieces && { innerPieces: whole.innerPieces }),
          }),
          jobNotes: linesOf(
            joinNote !== null && `Join: ${joinNote}`,
            !!sleeve && `Inner sleeve board: ${boardMakeText(sleeve)}`,
            made && (draft?.floorNotes ?? []),
            made &&
              whole?.rollGrade !== undefined &&
              !hasBoard(mainBoard) &&
              `Board: ${whole.rollGrade} (not on the board list)`,
            outsideNotes(draft?.outsideWork ?? []),
            made && runsOf(unitRoute),
            !kitPieces &&
              typedBoard(
                mainBoard,
                draft?.board ?? null,
                quoteType === "custom" ? draft?.sheets[0]?.label : null,
              ),
            unitUnrouted.length > 0 && unroutedNote(unitUnrouted),
          ).join("\n"),
          internalNotes: internalNotes.join("\n"),
          // What the customer's copy asked for prints on every job sheet of the item.
          specialRequirements: [requirementsText(row.notesDoc), instructions]
            .filter((text) => text !== "")
            .join("\n"),
          externalNotes: row.customerNotes,
        };
        // It may have been renumbered since the quote took it.
        const itemNo = old?.specNo ?? row.itemNo;
        const spec = yield* specs.unread.create({
          customerCode: row.customerCode,
          ...(itemNo !== null && {
            quoted: {
              itemNo,
              versionNo: itemNo === row.itemNo ? row.itemVersion : 0,
              reference: row.reference,
              ...(old && {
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
          ...(priced && { priceUnitCode: priced.priceUnitCode }),
          palletPrice: (priced ?? row).palletPrice,
          route:
            rebuilt === null ? route : withKeptSteps(route, rebuilt.old.route, rebuilt.keepSteps),
        });
        // What the purchase order of each outside step starts from.
        if (outsideWork.length > 0) {
          yield* sql`
              UPDATE spec_versions v SET outside_work = ${JSON.stringify(outsideWork)}::jsonb
              FROM specs s
              WHERE v.spec_id = s.id AND s.item_no = ${spec.specNo} AND v.version_no = ${spec.versionNo}
            `;
        }
        if (made) {
          const { ratesKey } = engines.engine(quoteType);
          yield* rememberMachines(sql, engines, ctx, ratesKey, picked, known);
        }
        const specRef = versionOf(spec);
        const itemBreaks: ReadonlyArray<SpecQtyBreakInput> =
          priced?.qtyBreaks.map((b) => {
            const now =
              unpriced === null ? qtyBreaks.find((q) => q.quantity === b.quantity) : undefined;
            const totalCostPer1000 = now?.totalCostPer1000 ?? b.totalCostPer1000;
            return {
              quantity: b.quantity,
              ...(totalCostPer1000 !== null && { totalCostPer1000 }),
              ...(b.priceEach !== null && { priceEach: b.priceEach }),
              priceFixed: b.priceFixed,
              ...(b.minOrderValue !== null && { minOrderValue: b.minOrderValue }),
            };
          }) ?? qtyBreaks;
        yield* specs.unread.setQtyBreaks(specRef, itemBreaks);
        if (priced) yield* specs.copyIncreases(versionOf(priced), specRef);
        const charges = oneTime
          .map((c) => ({
            kind: c.kind,
            description: c.label.trim() || c.kind,
            price: r2(chargeFor(c)),
          }))
          .filter((c) => Number.isFinite(c.price) && c.price > 0);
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
          ...(priced ? [] : charges)
            .filter((c) => !old?.charges.some((o) => o.description === c.description))
            .map(({ description, price }) => ({ description, price })),
        ];
        if (specCharges.length > 0) yield* specs.unread.setCharges(specRef, specCharges);

        // A piece is sold only in the kit, so its breaks (the kit's, times the pieces a unit) carry
        // no price.
        const pieceRefs: Array<typeof specRef> = [];
        const before = old === null ? { made: [], others: [] } : yield* oldComponents(old);
        for (const [i, p] of pieces.entries()) {
          const again = before.made.find(
            (c) => c.notes.toLowerCase() === p.label.toLowerCase(),
          )?.specNo;
          const up = atLeastOne(p.numberUp);
          const board = pieceBoards[i]!;
          const floorNotes = p.floorNotes ?? [];
          const waiting = p.route.filter((r) => !isRouted(r, known)).map((r) => r.label);
          const pieceCombination = yield* combinationFor(p.board, board);
          const created = yield* specs.unread.create({
            customerCode: row.customerCode,
            ...(again && { quoted: { itemNo: again, versionNo: 0, reference: row.reference } }),
            description: p.description,
            altRef: `Quote ${row.reference}, ${p.label.toLowerCase()}`,
            contactId: row.contactId,
            styleId: null,
            deliveryAddressId,
            length16ths: sixteenths(p.blankLengthIn),
            width16ths: sixteenths(p.blankWidthIn),
            depth16ths: 0,
            ...layOut({ ...p, numberUp: up }),
            dieCut: p.dieCut,
            dieRef: p.dieCut ? dieRef : "",
            ...(p.handHoles && { handHoles: p.handHoles }),
            joint: "none",
            closure: "none",
            ...board,
            ...(pieceCombination && { boardCombination: pieceCombination }),
            printed: p.print !== undefined,
            printMethod: p.print ? "flexo" : null,
            colours: p.print ? itemColours(p.print.colours, p.print.inks) : [],
            palletQty: 0,
            internalNotes: [
              `From quote ${row.reference}: ${p.perUnit} in each ${description || "unit"} (item ${spec.specNo})`,
              ...p.jobNotes,
            ].join("\n"),
            jobNotes: linesOf(
              floorNotes,
              runsOf(p.route),
              !floorNotes.some((note) => note.includes(CUSTOMER_BOARD_TEXT)) &&
                typedBoard(board, p.board, p.boardLabel ?? p.label),
              waiting.length > 0 && unroutedNote(waiting),
            ).join("\n"),
            route: routeOf(p.route, up).map((s, i) => ({ seq: (i + 1) * 10, ...s.op })),
          });
          const ref = versionOf(created);
          const quantities = [
            ...new Set(itemBreaks.map((b) => atLeastOne(b.quantity * p.perUnit))),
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
            `;
        }

        let orderNo: number | null = null;
        if (order !== undefined && orderBreak !== undefined && orderQty !== undefined) {
          for (const ref of [...pieceRefs, specRef]) {
            yield* specs.unread.setStatus({ ...ref, status: "approved" });
          }
          // The lead time the quote gave the customer, else the sales lead time as order entry
          // fills it in, on a day the plant works.
          const [[today], [account], chargeItemFor] = yield* atOnce([
            sql`
            SELECT ${
              row.leadTimeDays === null
                ? sql`plant_due_on(${businessDate()}::date, sales_lead_days)`
                : workingDaysAfter(sql, businessDate(), row.leadTimeDays)
            }::text AS day
            FROM system_parameters
          `.pipe(readToday),
            // In US dollars it is the US$ price the quote showed, at the quote's own US$ selling
            // divisor, which the order keeps. docs/sales.md, "Orders in US dollars".
            sql`
            SELECT currency_code AS "currencyCode" FROM customers
            WHERE code = ${row.customerCode}
          `.pipe(readAccountCurrency),
            quoteChargeItems(sql),
          ]);
          const addTo =
            order.addToOrderNo === undefined ? null : yield* orders.get(order.addToOrderNo);
          const todays =
            addTo === null
              ? yield* saleCurrencyFor(sql, account?.currencyCode ?? "CAD")
              : yield* orderCurrency(sql, addTo.orderNo);
          const currency =
            isForeign(todays) && ctx.settings.usdSell > 0
              ? { ...todays, rate: ctx.settings.usdSell }
              : todays;
          const sold = priceBreak ?? orderBreak;
          // Billed at a minimum, the amount is what was agreed. Too many pieces for 4 decimals to
          // come back to it (US$113.64 for 160,000) are ordered as one lot at the amount.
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
                dueOn: order.requiredDate ?? (today!.day as IsoDate),
                ...(addTo && { orderNo: addTo.orderNo }),
                customerPo: order.customerOrderRef ?? addTo?.customerPo ?? "",
                ...(row.contactId !== null && { contactId: row.contactId }),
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
            .pipe(Effect.catchTag("BelowMinimumOrderValue", Effect.die));
          orderNo = placed.orderNo;
          const bill = (
            kind: Parameters<typeof chargeItemFor>[0],
            description: string,
            value: number,
          ) =>
            sql`
                INSERT INTO sales_order_charges ${sql.insert({
                  order_no: placed.orderNo,
                  description,
                  charge_type: chargeItemFor(kind),
                  value: amountIn(value, currency),
                  recurring: false,
                })}
              `;
          // Billed once, on the order's first invoice (docs/departures.md, "Quote charges are
          // billed on the order"); later orders of the item get none.
          for (const c of charges) yield* bill(c.kind, c.description, c.price);
          // The truck freight worked out beside the price is part of what was quoted.
          const freight = freightEach(row.results, sold.seq);
          if (freight !== null && order.chargeFreight !== false) {
            yield* bill(
              "freight",
              `Freight for ${itemNumber(spec.specNo, spec.versionNo)}`,
              r2(freight * orderQty),
            );
          }
          // For its acknowledgement and BOL, under what an order it is added to says already.
          if (instructions !== "") {
            yield* sql`
                UPDATE sales_orders
                SET special_instructions = concat_ws(chr(10), nullif(special_instructions, ''),
                                                     ${instructions}::text)
                WHERE order_no = ${orderNo}
                  AND position(${instructions} IN special_instructions) = 0
              `;
          }
          // An open order it was added to has jobs already decided.
          if (order.sendForBoardDecision) {
            const jobs = yield* sql`
                SELECT w.wo_no AS "woNo" FROM works_orders w
                LEFT JOIN works_orders k ON k.wo_no = w.kit_wo_no
                JOIN sales_order_lines l
                  ON l.id = coalesce(w.sales_order_line_id, k.sales_order_line_id)
                WHERE l.id = ${placed.lineId} AND w.status <> 'cancelled' ORDER BY w.wo_no
              `.pipe(readJobs);
            for (const { woNo } of jobs) {
              // A kit's own job, and one on stock board.
              if ((yield* boardBuying.forDecision(woNo)) === null) continue;
              yield* decisions.send({ woNo });
            }
          }
        }

        yield* carryFiles(row.id, spec.specId);
        if (row.aiSourceFile !== null) yield* carryOldQuote(row.id, spec.specId);
        // So the item shows its costing and can be recosted.
        if (made) {
          const inputs = costingInputsOf(
            run.inputs,
            (priced ? itemBreaks : chosen).map(({ quantity }) => {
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
            `;
        }
        // New die or plates go on Tooling to order, with what the customer is charged for them
        // (Trello card 69). Nothing is bought until someone raises the PO.
        const chargeOf = (kind: "die" | "plates") =>
          r2(
            oneTime
              .filter((c) => c.kind === kind)
              .reduce((total, c) => total + Math.max(0, chargeFor(c)), 0),
          );
        // As whoever converts says, else the quote's ticks and what it charges for when the job is
        // made here. A die's number doesn't say it exists: a new one can have its number.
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
            ? [{ kind: "plate", colours: plateColours, charge: chargeOf("plates") }]
            : []),
        ];
        for (const { kind, colours, charge } of needs) {
          yield* sql`
              INSERT INTO tooling_needs ${sql.insert({
                kind,
                spec_id: spec.specId,
                sales_order_no: orderNo,
                quote_id: row.id,
                colours,
                charge: Number.isFinite(charge) ? charge : 0,
                created_by: yield* actorId,
              })}
            `;
        }

        yield* quotes.recordConverted(row, {
          specId: spec.specId,
          versionNo: spec.versionNo,
          item: itemNumber(spec.specNo, spec.versionNo),
          orderNo,
        });
        return { ...specRef, pieces: pieceRefs, orderNo } satisfies ConvertedItem;
      },
      atomic(sql),
      fewerTrips(sql),
    );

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

    return {
      preview,
      convert,
      convertOnto: place,
    };
  }),
}) {
  static readonly layer = Layer.effect(ConvertQuote, ConvertQuote.make);
}
