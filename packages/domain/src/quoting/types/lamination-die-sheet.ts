import { ceilInt, columnLabel, inchesText, intText, marginOf, num } from "../common.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  CalcRow,
  OrderSheet,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecPieceDraft,
  SpecRouteDraft,
} from "../types.ts";
import {
  type DieSheet,
  type DieSheetLayout,
  dieOnSheet,
  dieSheetLayout,
  dieSheetNote,
  dieSheetSummary,
  specDieSize,
} from "./boxes/die-sheet.ts";
import { boxesRatesOf } from "./boxes.ts";

/**
 * A laminated product cut several out of one laminated sheet (docs/quoting.md, "Die cutting a
 * laminated quote"). Its boards are bought, printed and laminated at the sheet size (the die's
 * finished size and the trim) and the die cuts the pieces out afterwards, so the laminated engine
 * prices the sheet, at ⌈pieces ÷ number out⌉ sheets, and each figure is shared among its pieces.
 */

export interface LaminationSheetType<I> {
  /**
   * The laminated piece the die cuts out, inches; null when it can't be laid out: a box quoted by
   * its inside size, an inner of another size, or a piece joined from two sheets.
   */
  readonly piece: (inputs: I) => { readonly w: number; readonly l: number } | null;
  /** The inputs with every board cut to a sheet instead of the piece. */
  readonly onSheet: (inputs: I, sheetW: number, sheetL: number) => I;
}

/** The die laid out on its sheet; null when the quote has none or the piece can't be laid out. */
export const laminationDieLayout = <I>(
  type: LaminationSheetType<I>,
  inputs: I,
  sheet: DieSheet | undefined,
  ctx: QuotingContext,
): DieSheetLayout | null => {
  const piece = sheet ? type.piece(inputs) : null;
  if (!sheet || !piece || !(piece.w > 0 && piece.l > 0)) return null;
  return dieSheetLayout(sheet, piece, num(boxesRatesOf(ctx).dcGutter));
};

const sheetsFor = (pieces: number, lay: DieSheetLayout) => Math.max(1, ceilInt(pieces / lay.out));

/** Figures of a laminated column that are for the run or a share, not dollars a piece. */
const NOT_PER_PIECE = /^(marginShown|orderTotal|labourHrs|.*Msf)$/;

const outOfSheet = (s: OrderSheet, lay: DieSheetLayout): OrderSheet => ({
  ...s,
  label: s.label.replace(/Blank$/, "Sheet"),
  up: s.up * lay.out,
});

/** A column priced per laminated sheet, as a column of `qty` pieces. */
const perPieceColumn = (col: CalcColumn, qty: number, lay: DieSheetLayout): CalcColumn => {
  const share = col.qty / qty;
  const cost = col.costPerPc * share;
  const price = col.pricePerPc * share;
  const values: Record<string, number | string | null> = {};
  for (const [key, v] of Object.entries(col.values)) {
    values[key] =
      typeof v !== "number" || NOT_PER_PIECE.test(key)
        ? v
        : key === "made"
          ? v * lay.out
          : v * share;
  }
  return {
    ...col,
    key: `q${qty}`,
    label: columnLabel("qty", qty),
    qty,
    costPerPc: cost,
    pricePerPc: price,
    total: price * qty,
    marginPct: marginOf(price, cost),
    values,
    orderSheets: col.orderSheets.map((s) => outOfSheet(s, lay)),
  };
};

/** Every row any column's run has, each where the first run to have it puts it. */
const allRows = (results: ReadonlyArray<CalcResult>): ReadonlyArray<CalcRow> => {
  const rows: Array<CalcRow> = [];
  for (const r of results) {
    let at = -1;
    for (const row of r.rows) {
      const same = rows.findIndex((x) => x.key === row.key);
      at = same >= 0 ? same : at + 1;
      if (same < 0) rows.splice(at, 0, row);
    }
  }
  return rows;
};

const sheetWords = (
  summary: CalcResult["summary"],
  piece: string,
  lay: DieSheetLayout,
): CalcResult["summary"] => [
  { label: "One piece (W × L)", value: piece },
  ...dieSheetSummary(lay),
  ...summary
    .filter((s) => s.label !== "Blank" && s.label !== "Quoted by blank")
    .map((s) => ({
      ...s,
      label: s.label.replace(/ blank$/, " sheet"),
      value: s.value
        .replace(/cut to (the blank|the outer's blank)$/, "bought at the sheet size")
        .replace("pcs/hr", "sheets/hr"),
    })),
];

/** The quote priced on its die's sheet. */
export const calcOnDieSheet = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  type: LaminationSheetType<I>,
  inputs: I,
  lay: DieSheetLayout,
  ctx: QuotingContext,
): CalcResult => {
  const on = type.onSheet(inputs, lay.sheetW, lay.sheetL);
  const qtys = [
    ...new Set(inputs.columns.values.map((v) => Math.round(num(v))).filter((v) => v > 0)),
  ].sort((a, b) => a - b);
  // A sheet count two quantities share can be at another gross profit for each.
  const runs = qtys.map((qty) => {
    const sheets = sheetsFor(qty, lay);
    const gp = inputs.gpByCol?.[`q${qty}`];
    return engine.calc(
      {
        ...on,
        columns: { mode: "qty", values: [sheets] },
        gpByCol: gp === undefined ? {} : { [`q${sheets}`]: gp },
      },
      ctx,
    );
  });
  const first = runs[0] ?? engine.calc(on, ctx);
  const piece = type.piece(inputs);
  return {
    ...first,
    columns: runs.flatMap((r, i) => r.columns.map((c) => perPieceColumn(c, qtys[i] ?? c.qty, lay))),
    rows: runs.length > 0 ? allRows(runs) : first.rows,
    summary: sheetWords(
      first.summary,
      piece ? `${inchesText(piece.w)} × ${inchesText(piece.l)} in` : "—",
      lay,
    ),
    warnings: [...new Set([first, ...runs].flatMap((r) => r.warnings))],
  };
};

const onPieces =
  (lay: DieSheetLayout) =>
  (step: SpecRouteDraft): SpecRouteDraft =>
    step.basis === "pieces" ? { ...step, runPerHour: step.runPerHour * lay.out } : step;

type Cut = Pick<
  SpecPieceDraft,
  "blankWidthIn" | "blankLengthIn" | "numberUp" | "layout" | "orderedSheet" | "dieSize"
>;

/**
 * A board bought at the sheet size as the item keeps it: the finished piece, the number out and
 * the sheet. A stock sheet that gives more than one laminated sheet keeps only its number out, as
 * its own trim is not the die's.
 */
const pieceCut = (
  draft: Pick<SpecPieceDraft, "numberUp" | "orderedSheet">,
  piece: { readonly w: number; readonly l: number },
  lay: DieSheetLayout,
): Cut => {
  const sheet = draft.orderedSheet;
  const one = draft.numberUp === 1;
  const die = sheet ? dieOnSheet(lay, sheet.widthIn, sheet.lengthIn) : lay;
  return {
    blankWidthIn: piece.w,
    blankLengthIn: piece.l,
    numberUp: draft.numberUp * lay.out,
    ...(sheet ? { orderedSheet: sheet } : {}),
    ...(one
      ? {
          layout: { across: lay.across, along: lay.along, turned: lay.turned },
          ...specDieSize(die),
        }
      : {}),
  };
};

/** The item of a quote priced on its die's sheet: each board's sheets, and the pieces out of them. */
export const specOnDieSheet = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  type: LaminationSheetType<I>,
  inputs: I,
  lay: DieSheetLayout,
  column: CalcColumn,
  ctx: QuotingContext,
): SpecDraft => {
  const on = type.onSheet(inputs, lay.sheetW, lay.sheetL);
  const sheets = sheetsFor(num(column.qty), lay);
  const draft = engine.toSpec(on, { ...column, key: `q${sheets}`, qty: sheets }, ctx);
  const piece = type.piece(inputs) ?? { w: 0, l: 0 };
  const said = engine.describe(inputs, ctx);
  const sheetTitle = engine.describe(on, ctx).title;
  const { layout: _, kit, ...rest } = draft;
  const made = num(column.values.made);
  const reworded = (note: string) =>
    note.replace(sheetTitle, said.title).replace("Cut to the blank", "Sheet size");
  return {
    ...rest,
    ...pieceCut(draft, piece, lay),
    description: [said.title, ...said.lines.slice(1)].join(", "),
    route: draft.route.map(onPieces(lay)),
    sheets: draft.sheets.map((s) => outOfSheet(s, lay)),
    jobNotes: [
      `${said.title} · ${intText(num(column.qty))} good pieces from ${intText(sheets)} laminated sheets${
        made > 0 ? ` (${intText(made)} pieces made, with spoilage)` : ""
      }`,
      dieSheetNote(lay),
      ...draft.jobNotes.slice(1).map(reworded),
    ],
    ...(kit
      ? {
          kit: {
            ...kit,
            route: kit.route.map(onPieces(lay)),
            pieces: kit.pieces.map((p) => {
              const { layout: __, ...layer } = p;
              return {
                ...layer,
                ...pieceCut(p, piece, lay),
                description: p.description.replace(sheetTitle, said.title),
                route: p.route.map(onPieces(lay)),
                jobNotes: [...p.jobNotes.map(reworded), dieSheetNote(lay)],
              };
            }),
          },
        }
      : {}),
  };
};
