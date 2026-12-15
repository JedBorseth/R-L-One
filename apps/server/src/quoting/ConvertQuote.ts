import {
  type BoardSpec,
  ConversionBoard,
  ConversionStep,
  type ConvertQuoteInput,
  ConvertQuoteResult,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  itemNumber,
  type NotFound,
  QuoteConversionPreview,
  QuoteNoteBlock,
  type QuoteTypeId,
  type SpecChargeInput,
  type SpecQtyBreakInput,
  type SpecRouteOpInput,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import {
  type CalcColumn,
  type CalcResult,
  intText,
  parseStockGrade,
  type QuotingContext,
  r2,
  r4,
  type SpecDraft,
  type SpecRouteDraft,
  sheetText,
  stockBoardMatches,
  stockBoardQuery,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SalesOrderRepo } from "../sales/SalesOrderRepo.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { type EngineRun, QuoteEngines } from "./QuoteEngines.ts";
import { QuoteRepo } from "./QuoteRepo.ts";

/** A spec holds at most this many quantity breaks. */
const MAX_SPEC_BREAKS = 10;

const finiteNonNeg = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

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
  return {
    columns: arr(r.columns),
    rows: arr(r.rows),
    summary: arr(r.summary),
    warnings: arr(r.warnings),
    nearBreaks: arr(r.nearBreaks),
    oneTime: arr(r.oneTime),
    alternatives: arr(r.alternatives),
  };
};

const decodeMachines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);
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
const decodeSupplier = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ supplierCode: Schema.NullOr(Schema.String) })),
);
const StyleRow = Schema.Struct({
  id: Schema.Int,
  styleNo: Schema.String,
  fluteCode: Schema.String,
  description: Schema.String,
});
type StyleRow = typeof StyleRow.Type;
const decodeStyles = Schema.decodeUnknownEffect(Schema.Array(StyleRow));

/**
 * Words an RL One style is known by, for each style a quote type names: its number in the
 * FEFCO code (OrderlineBOX numbers slotted boxes that way) and its name. A style matches when
 * its number is one of them or its description contains one.
 */
const STYLE_WORDS: ReadonlyArray<readonly [RegExp, ReadonlyArray<string>]> = [
  [/^RSC$/, ["RSC", "0201", "REGULAR SLOTTED"]],
  [/^HSC$/, ["HSC", "0200", "HALF SLOTTED"]],
  [/^FOL TOP RSC BOTTOM$/, ["0204"]],
  [/^FOL$/, ["FOL", "0203", "FULL OVERLAP"]],
  [/^PAD$/, ["PAD", "PADS"]],
  [/^PARTITION/, ["PART", "PARTITION"]],
  [/^TRAY$/, ["TRAY"]],
  [/WRAP/, ["WRAP", "WRAPAROUND"]],
  [/^SLEEVE$/, ["SLEEVE"]],
  [/MAILER/, ["MAILER", "0427"]],
  [/^DIE[- ]CUT$/, ["DIECUT", "DIE CUT", "DIE-CUT"]],
  [/^SHEET$/, ["SHEET", "SHEETS"]],
  [/^KIT$/, ["KIT", "KITTING"]],
  [/^LAMINATED$/, ["LAM", "LAMINATED"]],
  [/^TWO PIECE$/, ["TWO PIECE", "2PC"]],
];

/** The RL One style for a quote's style words, preferring the board's flute. */
const matchStyle = (
  styles: ReadonlyArray<StyleRow>,
  quoteStyle: string,
  flute: string | null,
): StyleRow | null => {
  const text = quoteStyle.trim().toUpperCase();
  if (text === "") return null;
  const words = STYLE_WORDS.find(([re]) => re.test(text))?.[1] ?? [text];
  const hits = styles.filter((st) => {
    const no = st.styleNo.toUpperCase();
    const desc = st.description.toUpperCase();
    return words.some((w) => no === w || (w.length > 3 && desc.includes(w)));
  });
  // The first word is the best name for it: a style numbered with it comes first.
  const rank = (st: StyleRow) => {
    const i = words.indexOf(st.styleNo.toUpperCase());
    return i < 0 ? words.length : i;
  };
  const sorted = [...hits].sort((a, b) => rank(a) - rank(b));
  const wanted = flute?.toUpperCase() ?? null;
  return (
    (wanted === null ? undefined : sorted.find((st) => st.fluteCode.toUpperCase() === wanted)) ??
    (wanted === null ? sorted[0] : undefined) ??
    null
  );
};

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

/** What the engine says the job is, with its route checked against RL One's machines. */
interface Analysis {
  readonly draft: SpecDraft | null;
  readonly column: CalcColumn | undefined;
  readonly run: EngineRun;
  readonly routeDrafts: ReadonlyArray<SpecRouteDraft>;
  readonly known: ReadonlySet<string>;
}
const decodeToday = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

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
 * die and print colours where the quote holds them; the chosen breaks as the spec's quantity
 * breaks (cost per 1000 = unit cost × 1000, price each = the quoted unit price, price pinned);
 * one-time charges as LOT spec charges; the route rows whose rate row names an active RL One
 * machine; the requirements page as special requirements; and the job notes: quote and board,
 * print colours, the engine's job lines, the sheets to order with scores, the quote's internal
 * notes, and route steps without a machine. The delivery address is the one picked, else the
 * customer's default.
 * When it raises an order, the one-time charges also become that order's non-recurring
 * charges, so the first invoice bills them.
 * The spec starts pending; raising an order approves it first (only approved specs order).
 */
export class ConvertQuote extends Context.Service<
  ConvertQuote,
  {
    readonly preview: (
      quoteNo: number,
    ) => Effect.Effect<QuoteConversionPreview, NotFound, CurrentUser>;
    readonly convert: (
      input: ConvertQuoteInput,
    ) => Effect.Effect<
      ConvertQuoteResult,
      NotFound | InvalidState | UnknownReference | ValidationFailed,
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

      /** The engine's spec for one column, and which of its route steps have a machine. */
      const analyse = Effect.fn("ConvertQuote.analyse")(function* (
        quoteType: QuoteTypeId,
        inputs: unknown,
        results: CalcResult,
        seq: number,
        ctx: QuotingContext,
      ) {
        const column: CalcColumn | undefined = results.columns[seq - 1];
        const run = engines.run(quoteType, inputs, ctx);
        const draft: SpecDraft | null =
          column === undefined ? null : engines.toSpec(quoteType, run.inputs, column, ctx);
        const routeDrafts = draft?.route ?? [];
        const codes = [
          ...new Set(routeDrafts.flatMap((r) => (r.machineCode ? [r.machineCode] : []))),
        ];
        const machines =
          codes.length === 0
            ? []
            : yield* sql`
                SELECT code FROM machines WHERE active AND ${sql.in("code", codes)}
              `.pipe(Effect.flatMap(decodeMachines), Effect.orDie);
        const known = new Set(machines.map((m) => m.code));
        return { draft, column, run, routeDrafts, known } satisfies Analysis;
      });

      /** Every active board, those matching the quote's board first, and the one to use. */
      const boardsFor = Effect.fn("ConvertQuote.boardsFor")(function* (draft: SpecDraft | null) {
        const rows = yield* sql`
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
        `.pipe(Effect.flatMap(decodeBoards), Effect.orDie);
        const board: BoardSpec | null = draft?.board ?? null;
        const query = board === null ? null : stockBoardQuery(board);
        const matches = (r: BoardRow) => {
          if (query === null) return false;
          const grade = parseStockGrade(r.grade, r.fluteCode);
          return grade !== null && stockBoardMatches(query, grade);
        };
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
        let suggested: { readonly kind: "supplier" | "stock"; readonly id: number } | null = null;
        if (board !== null) {
          // A stock sheet the quote cuts from, when RL One stocks that size in that grade.
          const sheet = draft?.stockSheet;
          const stock = sheet
            ? rows.find((r) => r.kind === "stock" && matches(r) && sameSheet(r, sheet))
            : undefined;
          // Else the grade from the price book's supplier, else from anyone.
          const [book] =
            board.supplier === "auto"
              ? []
              : yield* sql`
                  SELECT supplier_code AS "supplierCode" FROM board_price_books
                  WHERE code = ${board.supplier}
                `.pipe(Effect.flatMap(decodeSupplier), Effect.orDie);
          const supplier = rows.filter((r) => r.kind === "supplier" && matches(r));
          const pick =
            stock ??
            supplier.find((r) => book?.supplierCode && r.supplierCode === book.supplierCode) ??
            supplier[0];
          if (pick) suggested = { kind: pick.kind, id: pick.id };
        }
        const sorted = [...boards].sort((a, b) => Number(b.matches) - Number(a.matches));
        return { boards: sorted, suggested };
      });

      const styleFor = Effect.fn("ConvertQuote.styleFor")(function* (draft: SpecDraft | null) {
        if (!draft?.style) return null;
        const styles = yield* sql`
          SELECT id, style_no AS "styleNo", flute_code AS "fluteCode", description
          FROM styles WHERE live ORDER BY style_no, flute_code
        `.pipe(Effect.flatMap(decodeStyles), Effect.orDie);
        return matchStyle(styles, draft.style, draft.board?.flute ?? null);
      });

      const steps = (a: Analysis) =>
        a.routeDrafts.map(
          (r) =>
            new ConversionStep({
              label: r.label,
              machineCode: r.machineCode,
              problem: !r.machineCode
                ? "no_machine"
                : a.known.has(r.machineCode)
                  ? null
                  : "unknown_machine",
            }),
        );

      const preview = Effect.fn("ConvertQuote.preview")(function* (quoteNo: number) {
        const quote = yield* quotes.get(quoteNo);
        const ctx = yield* quotes.context();
        const quoteType = quote.quoteType as QuoteTypeId;
        const first = quote.breaks.find((b) => b.quantity > 0) ?? quote.breaks[0];
        const a = yield* analyse(
          quoteType,
          quote.inputs,
          storedResult(quote.results),
          first?.seq ?? 1,
          ctx,
        );
        const { boards, suggested } = yield* boardsFor(a.draft);
        const style = yield* styleFor(a.draft);
        return new QuoteConversionPreview({
          quoteNo: quote.quoteNo,
          ratesKey: engines.engine(quoteType).ratesKey,
          boardLabel: a.draft?.boardLabel ?? a.run.description.boardLabel,
          boardRequired: a.draft?.board != null,
          boards,
          suggestedBoard: suggested,
          style: a.draft?.style ?? "",
          suggestedStyleId: style?.id ?? null,
          palletQty: Math.max(0, Math.round(a.draft?.palletQty ?? 0)),
          dieRef: a.draft?.dieRef ?? "",
          dieCut: a.draft?.dieCut ?? false,
          colours: a.draft?.printed ? Math.max(0, Math.round(a.draft.colours)) : 0,
          steps: steps(a),
        });
      });

      const convert = Effect.fn("ConvertQuote.convert")(function* (input: ConvertQuoteInput) {
        const result = yield* Effect.gen(function* () {
          const locked = yield* quotes.lock(input.quoteNo);
          const { row } = locked;
          const key = row.reference;
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "Quote", key, message }));
          if (row.specId !== null) {
            return yield* refuse(`The quote is already converted to item ${row.specNo}`);
          }
          if (row.status === "lost") return yield* refuse("A lost quote cannot be converted");
          if (row.customerCode === null) {
            return yield* refuse("Pick a customer before converting the quote");
          }
          if (locked.needsApproval) {
            return yield* refuse("The quote needs approval before it is converted");
          }
          if (input.supplierMaterialId !== undefined && input.stockBoardPartId !== undefined) {
            return yield* new ValidationFailed({
              message: "Pick one board: a supplier's grade or a stock board, not both",
            });
          }
          const boughtIn = input.boughtIn;

          // The breaks the spec carries, in quantity order.
          const bySeq = new Map(locked.breaks.map((b) => [b.seq, b]));
          const seqs = input.breakSeqs ?? locked.breaks.map((b) => b.seq);
          const chosen = [];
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
          if (chosen.length > MAX_SPEC_BREAKS) {
            return yield* new ValidationFailed({
              message: `An item holds at most ${MAX_SPEC_BREAKS} quantity breaks; choose which to carry`,
            });
          }
          const qtyBreaks: Array<SpecQtyBreakInput> = [];
          for (const b of chosen) {
            const quantity = Math.round(b.quantity);
            if (quantity <= 0 || qtyBreaks.some((q) => q.quantity === quantity)) {
              return yield* new ValidationFailed({
                message: `Break ${b.seq} (${b.quantity}) cannot be an item quantity break`,
              });
            }
            qtyBreaks.push({
              quantity,
              totalCostPer1000: r4(Math.max(0, b.unitCost) * 1000),
              priceEach: r4(Math.max(0, b.unitPrice)),
              priceFixed: true,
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

          // What the engine says the job is, for the ordered (or first chosen) break.
          const ctx = yield* quotes.context();
          const results = storedResult(row.results);
          const main = orderBreak ?? chosen[0]!;
          const quoteType = row.quoteType as QuoteTypeId;
          const analysis = yield* analyse(quoteType, row.inputs, results, main.seq, ctx);
          const { draft, column, run, routeDrafts, known } = analysis;
          const boardLabel = draft?.boardLabel ?? run.description.boardLabel;

          // The board: as picked, else the one matching the quote's. A bought-in product is
          // not made here, so it needs none.
          let supplierMaterialId: number | null = input.supplierMaterialId ?? null;
          let stockBoardPartId: number | null = input.stockBoardPartId ?? null;
          if (boughtIn === undefined && supplierMaterialId === null && stockBoardPartId === null) {
            const { suggested } = yield* boardsFor(draft);
            if (suggested?.kind === "supplier") supplierMaterialId = suggested.id;
            if (suggested?.kind === "stock") stockBoardPartId = suggested.id;
            if (suggested === null && draft?.board != null) {
              return yield* new ValidationFailed({
                message: `Pick the board to buy: no active RL One board grade matches ${
                  boardLabel || "the quote's board"
                }`,
              });
            }
          }
          if (supplierMaterialId !== null) {
            const rows = yield* sql`
              SELECT 1 FROM supplier_materials sm
              JOIN materials m ON m.id = sm.material_id
              WHERE sm.id = ${supplierMaterialId} AND sm.active AND m.active
            `.pipe(Effect.orDie);
            if (rows.length === 0) {
              return yield* new ValidationFailed({
                message: `Supplier board ${supplierMaterialId} is not an active board grade`,
              });
            }
          }
          const styleId =
            input.styleId !== undefined ? input.styleId : ((yield* styleFor(draft))?.id ?? null);

          // Delivery: as picked, else the customer's default address.
          let deliveryAddressId: number | null = input.deliveryAddressId ?? null;
          if (input.deliveryAddressId === undefined) {
            const [address] = yield* sql`
              SELECT id FROM delivery_addresses
              WHERE customer_code = ${row.customerCode} AND is_default AND active
              ORDER BY number LIMIT 1
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            deliveryAddressId = address?.id ?? null;
          }

          // Route: rows on an active RL One machine; the rest go to the job notes. A
          // bought-in product has no route.
          const numberUp = Math.max(
            1,
            Number.isFinite(draft?.numberUp) ? Math.round(draft!.numberUp) : 1,
          );
          const route: Array<SpecRouteOpInput> = [];
          const unrouted: Array<string> = [];
          for (const r of boughtIn === undefined ? routeDrafts : []) {
            if (r.machineCode && known.has(r.machineCode)) {
              // A spec's run speed is blanks per hour; a sheet makes `numberUp` blanks.
              const perHour = r.basis === "sheets" ? r.runPerHour * numberUp : r.runPerHour;
              route.push({
                seq: (route.length + 1) * 10,
                machineCode: r.machineCode,
                ...(r.piece ? { piece: r.piece } : {}),
                setupMinutes: Math.round(finiteNonNeg(r.setupMinutes)),
                runSpeed: r2(finiteNonNeg(perHour)),
                operators: Math.round(finiteNonNeg(r.operators)),
              });
            } else {
              unrouted.push(
                `${r.label}${r.machineCode ? ` (machine ${r.machineCode} not in RL One)` : ""}: ` +
                  `set-up ${Math.round(r.setupMinutes)} min, ${intText(r.runPerHour)} ${r.basis}/h, ` +
                  `${r.operators} operator${r.operators === 1 ? "" : "s"}`,
              );
            }
          }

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
          if (draft?.style) notes.push(`Style: ${draft.style}`);
          if (boardLabel) notes.push(`Board: ${boardLabel}`);
          if (draft?.printed) {
            notes.push(`Print: ${draft.colours} colour${draft.colours === 1 ? "" : "s"}`);
          }
          notes.push(...(draft?.jobNotes ?? []));
          const sheets = draft?.sheets.length ? draft.sheets : (column?.orderSheets ?? []);
          if (sheets.length > 0 && boughtIn === undefined) {
            notes.push(`Sheets to order for ${intText(column?.qty ?? main.quantity)}:`);
            for (const s of sheets) {
              notes.push(
                `- ${s.label ? `${s.label}: ` : ""}${sheetText(s)}${
                  s.boardLabel ? ` · ${s.boardLabel}` : ""
                }${s.scores ? ` · scores ${s.scores}` : ""}`,
              );
            }
          }
          if (row.internalNotes.trim() !== "") {
            notes.push("Quote notes:", row.internalNotes.trim());
          }
          if (unrouted.length > 0) {
            notes.push("Steps with no RL One machine:");
            notes.push(...unrouted.map((u) => `- ${u}`));
          }

          const description =
            draft?.description ||
            [run.description.title, boardLabel].filter((s) => !!s).join(" · ") ||
            row.description ||
            row.title;
          const printed = draft?.printed ?? false;
          const colourCount = printed ? Math.min(5, Math.max(1, Math.round(draft!.colours))) : 0;

          // A blank with scores is as long and wide as they add up to, so a cut to its
          // scores (a laminated box's sleeve) is the blank to the 1/16".
          const mill = draft?.scores ? scoreParts(draft.scores.mill) : [];
          const cross = draft?.scores ? scoreParts(draft.scores.cross) : [];
          const sum = (parts: ReadonlyArray<number>) => parts.reduce((a, b) => a + b, 0);

          // The ordered sheet (rl-erp `toJob` materials): the engine's, else its first sheet
          // to order when that is the one the spec's blanks are cut from.
          const firstSheet = draft?.sheets[0];
          const ordered =
            draft?.orderedSheet ??
            (firstSheet && Math.round(firstSheet.up) === numberUp
              ? {
                  widthIn: firstSheet.sheetW,
                  lengthIn: firstSheet.sheetL,
                  custom: true,
                }
              : undefined);
          const blankW = draft?.blankWidthIn ?? 0;
          const blankL = draft?.blankLengthIn ?? 0;
          // Number out across the deckle and along the chop: the engine's layout, else worked
          // out from the blank and the ordered sheet.
          const placed: SheetPlacement =
            draft?.layout && draft.layout.across * draft.layout.along === numberUp
              ? draft.layout
              : placeOnSheet(
                  numberUp,
                  blankW,
                  blankL,
                  ordered?.widthIn ?? 0,
                  ordered?.lengthIn ?? 0,
                  !draft?.scores,
                );
          // A turned blank is kept as it sits on the sheet: the spec's blank width is the one
          // across the deckle, as the job sheet multiplies it by the number out deckle.
          const turned = placed.turned && !draft?.scores;
          const blankWidth16ths = mill.length ? sum(mill) : sixteenths(turned ? blankL : blankW);
          const blankLength16ths = cross.length ? sum(cross) : sixteenths(turned ? blankW : blankL);
          const sheetDeckle16ths = ordered ? sixteenths(ordered.widthIn) : 0;
          const sheetChop16ths = ordered ? sixteenths(ordered.lengthIn) : 0;
          const hasSheet = sheetDeckle16ths > 0 && sheetChop16ths > 0;
          const glueFlap16ths = sixteenths(draft?.glueFlapIn ?? 0);
          const spec = yield* specs.create({
            customerCode: row.customerCode,
            ...(row.itemNo === null
              ? {}
              : {
                  quoted: {
                    itemNo: row.itemNo,
                    versionNo: row.itemVersion,
                    reference: row.reference,
                  },
                }),
            description,
            altRef: `Quote ${row.reference}`,
            contactId: row.contactId,
            styleId,
            deliveryAddressId,
            length16ths: sixteenths(draft?.lengthIn ?? run.description.dims?.length ?? 0),
            width16ths: sixteenths(draft?.widthIn ?? run.description.dims?.width ?? 0),
            depth16ths: sixteenths(draft?.depthIn ?? run.description.dims?.depth ?? 0),
            blankWidth16ths,
            blankLength16ths,
            ...(draft?.scores ? { millScores16ths: mill, crossScores16ths: cross } : {}),
            numberOutDeckle: placed.across,
            numberOutChop: placed.along,
            ...(hasSheet
              ? { sheetDeckle16ths, sheetChop16ths, sheetCustom: ordered?.custom ?? true }
              : {}),
            ...(glueFlap16ths > 0 ? { glueFlap16ths } : {}),
            dieCut: draft?.dieCut ?? false,
            dieRef: (input.dieRef ?? draft?.dieRef ?? "").trim(),
            ...(draft?.joint ? { joint: draft.joint } : {}),
            ...(draft?.closure ? { closure: draft.closure } : {}),
            supplierMaterialId: boughtIn === undefined ? supplierMaterialId : null,
            stockBoardPartId: boughtIn === undefined ? stockBoardPartId : null,
            printed,
            printMethod: printed ? (draft?.printMethod ?? null) : null,
            // The quote prices a number of colours, not which: named on the spec later.
            colours: Array.from({ length: colourCount }, (_, i) => `Colour ${i + 1}`),
            palletQty: input.palletQty ?? Math.max(0, Math.round(draft?.palletQty ?? 0)),
            boughtIn: boughtIn !== undefined,
            boughtInType: boughtIn ?? null,
            ...(draft?.innerSleeve ? { innerSleeve: true } : {}),
            jobNotes: notes.join("\n"),
            specialRequirements: requirementsText(row.notesDoc),
            externalNotes: row.customerNotes,
            route,
          });
          const specRef = { specNo: spec.specNo, versionNo: spec.versionNo };
          yield* specs.setQtyBreaks(specRef, qtyBreaks);
          const charges: Array<SpecChargeInput> = results.oneTime
            .filter((c) => Number.isFinite(c.amount) && c.amount > 0)
            .map((c) => ({ description: c.label.trim() || c.kind, price: r2(c.amount) }));
          if (charges.length > 0) yield* specs.setCharges(specRef, charges);

          let orderNo: number | null = null;
          if (input.order !== undefined && orderBreak !== undefined && orderQty !== undefined) {
            yield* specs.setStatus({ ...specRef, status: "approved" });
            const [today] = yield* sql`
              SELECT (current_date + ${ctx.settings.leadTimeDays}::int)::text AS day
            `.pipe(Effect.flatMap(decodeToday), Effect.orDie);
            const created = yield* orders
              .createFromSpec({
                ...specRef,
                quantity: orderQty,
                price: r4(Math.max(0, orderBreak.unitPrice)),
                dueOn: input.order.requiredDate ?? (today!.day as IsoDate),
                ...(input.order.customerOrderRef === undefined
                  ? {}
                  : { customerPo: input.order.customerOrderRef }),
              })
              .pipe(
                // A new spec's breaks carry no minimum order value, so this cannot happen.
                Effect.catchTag("BelowMinimumOrderValue", (e) => Effect.die(e)),
              );
            orderNo = created.order.orderNo;
            // Plates, dies and tooling are billed once, on the order's first invoice
            // (rl-erp round 22; docs/orderline-departures.md, "Quote charges are billed on
            // the order").
            // Later orders from the spec, and repeat orders, get none.
            if (charges.length > 0) {
              yield* orders
                .setCharges({
                  orderNo,
                  charges: charges.map((c) => ({
                    description: c.description,
                    value: c.price,
                    recurring: false,
                  })),
                })
                .pipe(Effect.orDie);
            }
          }

          const [specRow] = yield* sql`SELECT id FROM specs WHERE item_no = ${spec.specNo}`.pipe(
            Effect.flatMap(decodeIds),
            Effect.orDie,
          );
          yield* quotes.recordConverted(row, {
            specId: specRow!.id,
            item: itemNumber(spec.specNo, spec.versionNo),
            orderNo,
          });
          return { specNo: spec.specNo, orderNo };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));

        const quote = yield* quotes.get(input.quoteNo).pipe(Effect.orDie);
        return new ConvertQuoteResult({
          quote,
          specNo: result.specNo,
          salesOrderNo: result.orderNo,
        });
      });

      return ConvertQuote.of({ preview, convert });
    }),
  );
}
