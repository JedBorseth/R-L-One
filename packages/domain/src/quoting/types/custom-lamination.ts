import type { BoardSpec } from "../../Quote.ts";
import { clone, dimsText, gpByColIfAny, intText, normalizeColumns, num, numOr } from "../common.ts";
import { setupFiguresPart } from "../copied-rates.ts";
import { BOUGHT_TO_SIZE, suppliedBoardNote } from "../route-notes.ts";
import type {
  CalcColumn,
  CalcResult,
  CalcRow,
  OrderSheet,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecPieceDraft,
} from "../types.ts";
import { fixed } from "./boxes/calc.ts";
import { carriedParts } from "./boxes/material-parts.ts";
import { coloursText, normalizePrint, printColours } from "./boxes/print.ts";
import {
  type BoxesInputs,
  type PieceStockSheet,
  priceFlatPiece,
  readPieceStockSheet,
} from "./boxes.ts";
import {
  LAMINATION_DEFAULT_RATES,
  type LaminationLam,
  laminatingText,
  laminationAtTodaysRates,
  laminationBoardRows,
  laminationBoardText,
  laminationColumn,
  laminationLamOf,
  laminationMade,
  laminationOrderText,
  laminationPieceFlags,
  laminationPieceWarnings,
  laminationRates,
  laminationResult,
  laminationSheetOf,
  laminatorRuns,
  laminatorStep,
  newLaminationBoard,
  normalizeLaminationBoard,
  normalizeLaminationLam,
  relabelLaminationSheet,
} from "./lamination.ts";
import type { LaminationDieCutInputs } from "./lamination-die-cut.ts";
import type { LaminationSheetType } from "./lamination-die-sheet.ts";
import { isRecord, recordOf, wholeQuantities } from "./shared.ts";

/**
 * Custom laminated (RL One, no rl-erp template): flat sheets, all cut to one blank, laminated
 * face to face. Like Laminated, but with as many layers as the job needs, each on its own
 * board. Quantity columns only; the laminator figures come from the "lamination" rate table.
 *
 * Each layer is priced as a flat piece (`priceFlatPiece`: the board price books, small runs, an
 * optional machine, and for the first layer Jumbo printing) at
 * made = ⌈laminated pieces × (1 + spoilage %)⌉. Every join between two layers is a laminator
 * pass with its own glue line. For Q good pieces (f = made ÷ Q, joins = layers − 1):
 *
 *   layers      = Σ layer cost/pc × f
 *   set-up      = joins × set-up min ÷ 60 × crew × $/hr each ÷ Q
 *   laminating  = joins × crew × $/hr each ÷ pieces/hr × f
 *   glue        = joins × blank sq ft ÷ 1000 × glue $/MSF × f
 *   price       = (layers + set-up + laminating + glue) ÷ (1 − margin) + the print add-on × f
 *   labour hrs  = joins × (set-up min ÷ 60 + made ÷ pieces/hr) × crew + the layers' labour hours
 *
 * A won quote's spec is a kit of one item per layer (its blank, sheet, board and machine
 * step), the laminator passes being the finished unit's own steps.
 */

export type CustomLaminationMachine = "none" | "aopack" | "jumbo" | "jumboprint";

export interface CustomLaminationLayer {
  readonly board: BoardSpec;
  /** Manual $/MSF (CAD) instead of the price books; null = price books. */
  readonly msfOverride: number | null;
  /** The machine the layer runs on before laminating; none = bought to size. */
  readonly machine: CustomLaminationMachine;
  /** Jumbo printing (the first layer only). */
  readonly print: BoxesInputs["print"];
  /** The stock sheet it is cut from; null (the usual) = the blank is ordered. */
  readonly stockSheet: PieceStockSheet | null;
  /** The layer is laid up from two sheets, being too big for one; left out for one. */
  readonly twoSheets?: true;
  /** The customer supplies this layer's board: no material in the price. */
  readonly boardSupplied?: true;
}

export interface CustomLaminationInputs extends LaminationDieCutInputs {
  /** The blank every layer is cut to, inches: across the flutes × along. */
  readonly blankW: number;
  readonly blankL: number;
  /** Layer 1 is the outside face. Two or more. */
  readonly layers: ReadonlyArray<CustomLaminationLayer>;
  readonly lam: LaminationLam;
  /** Margin, % of the selling price. */
  readonly marginPct: number;
}

export const CUSTOM_LAMINATION_MIN_LAYERS = 2;
export const CUSTOM_LAMINATION_MAX_LAYERS = 8;

export const CUSTOM_LAMINATION_MACHINES: Readonly<Record<CustomLaminationMachine, string>> = {
  none: "None",
  aopack: "AOpack",
  jumbo: "Jumbo",
  jumboprint: "Jumbo printing",
};

/** A new layer: C flute single wall, bought to size. */
export const newCustomLaminationLayer = (): CustomLaminationLayer => ({
  board: newLaminationBoard("C"),
  msfOverride: null,
  machine: "none",
  print: { colours: 1, coverage: 25, plateCost: 0 },
  stockSheet: null,
});

export const customLaminationLayerLabel = (i: number) => `Layer ${i + 1}`;

const defaults = (ctx: QuotingContext): CustomLaminationInputs => {
  const R = laminationRates(ctx);
  return {
    columns: { mode: "qty", values: [...R.columns] },
    blankW: 40,
    blankL: 48,
    layers: [newCustomLaminationLayer(), newCustomLaminationLayer(), newCustomLaminationLayer()],
    lam: laminationLamOf(R),
    setupFigures: { ...laminationLamOf(R) },
    marginPct: R.marginPct,
  };
};

const MACHINES = Object.keys(CUSTOM_LAMINATION_MACHINES) as ReadonlyArray<CustomLaminationMachine>;

const normalizeLayer = (raw: unknown, i: number): CustomLaminationLayer => {
  const d = newCustomLaminationLayer();
  const o = recordOf(raw);
  const machine = MACHINES.find((m) => m === o.machine) ?? d.machine;
  const msf = numOr(o.msfOverride, 0);
  return {
    board: normalizeLaminationBoard(o.board, d.board),
    msfOverride: msf > 0 ? msf : null,
    // Only the outside face is printed.
    machine: i > 0 && machine === "jumboprint" ? "jumbo" : machine,
    print: normalizePrint(o.print, d.print),
    stockSheet: readPieceStockSheet(o.stockSheet),
    ...laminationPieceFlags(o),
  };
};

const normalize = (raw: unknown, ctx: QuotingContext): CustomLaminationInputs => {
  const d = defaults(ctx);
  if (!isRecord(raw)) return d;
  const rawLayers = Array.isArray(raw.layers) ? raw.layers : d.layers;
  const layers = rawLayers.slice(0, CUSTOM_LAMINATION_MAX_LAYERS).map(normalizeLayer);
  while (layers.length < CUSTOM_LAMINATION_MIN_LAYERS) layers.push(newCustomLaminationLayer());
  return {
    columns: { mode: "qty", values: normalizeColumns(raw.columns, d.columns).values },
    blankW: Math.max(0, numOr(raw.blankW, d.blankW)),
    blankL: Math.max(0, numOr(raw.blankL, d.blankL)),
    layers,
    lam: normalizeLaminationLam(raw.lam, d.lam),
    marginPct: numOr(raw.marginPct, d.marginPct),
    ...gpByColIfAny(raw),
    ...setupFiguresPart(raw),
  };
};

/** The laminated piece a die cuts out of a laminated sheet, when it can be laid out on one. */
export const customLaminationSheetType: LaminationSheetType<CustomLaminationInputs> = {
  piece: (I) =>
    I.layers.every((l) => !l.twoSheets) && num(I.blankW) > 0 && num(I.blankL) > 0
      ? { w: num(I.blankW), l: num(I.blankL) }
      : null,
  onSheet: (I, blankW, blankL) => ({ ...I, blankW, blankL }),
};

/** Every layer priced as a flat piece cut to the blank, at the made quantities. */
const priceLayers = (I: CustomLaminationInputs, made: ReadonlyArray<number>, ctx: QuotingContext) =>
  I.layers.map((l) => priceFlatPiece({ ...l, W: num(I.blankW), L: num(I.blankL) }, made, ctx));

const blankText = (I: CustomLaminationInputs) => dimsText(num(I.blankW), num(I.blankL));

const calc = (I: CustomLaminationInputs, ctx: QuotingContext): CalcResult => {
  const qtys = wholeQuantities(I.columns.values);
  const priced = priceLayers(
    I,
    qtys.map((q) => laminationMade(I, q)),
    ctx,
  );
  const warnings = priced.flatMap((p, i) =>
    laminationPieceWarnings(p, customLaminationLayerLabel(i)),
  );
  const blankSqft = (num(I.blankW) * num(I.blankL)) / 144;
  if (!(blankSqft > 0)) warnings.push("Enter the blank width and length to price the layers.");
  const joins = I.layers.length - 1;
  const work = { joins, runs: joins * laminatorRuns(I.layers), glueSqft: blankSqft };

  const columns = qtys.map((q, ci) => {
    const f = laminationMade(I, q) / q;
    const layers = priced.map((p) => p.columns[ci]);
    const sum = (of: (c: CalcColumn | undefined) => number) =>
      layers.reduce((a, c) => a + of(c), 0);
    const unpriced = layers.findIndex((c) => c?.unpriced !== undefined);
    return laminationColumn(
      I,
      q,
      {
        cost: sum((c) => num(c?.costPerPc) * f),
        printAdd: sum((c) => num(c?.values.printAdd) * f),
        labourHrs: [sum((c) => num(c?.labourHrs))],
        values: Object.assign(
          {},
          ...layers.map((c, i) => {
            const insert = num(c?.values.insertCharge) * f;
            return {
              [`layer${i}`]: num(c?.costPerPc) * f - insert,
              ...(insert > 0 ? { [`layer${i}Insert`]: insert } : {}),
              ...carriedParts(c, `layer${i}Board`, f),
              [`layer${i}Msf`]: c?.msf ?? null,
              [`layer${i}Rule`]: c?.values.boardRule ?? null,
              [`layer${i}Board`]: num(c?.values.material) * f,
            };
          }),
        ),
        orderSheets: layers.flatMap((c, i) => layerSheets(I, i, c?.orderSheets ?? [])),
        unpriced:
          unpriced < 0
            ? undefined
            : `${customLaminationLayerLabel(unpriced).toLowerCase()}: ${layers[unpriced]?.unpriced}`,
      },
      work,
    );
  });

  const rows = I.layers.flatMap((l, i): ReadonlyArray<CalcRow> => {
    const label = customLaminationLayerLabel(i);
    return [
      {
        key: `layer${i}`,
        label: `${label} — board${l.machine === "none" ? "" : ` and ${CUSTOM_LAMINATION_MACHINES[l.machine]}`}`,
        fmt: "money4",
        ...(i === 0 ? { section: "Layers" } : {}),
      },
      ...laminationBoardRows(columns, `layer${i}`, label),
    ];
  });

  const summary = [
    { label: "Blank", value: `${blankText(I)} in · ${fixed(blankSqft, 3)} sq ft, every layer` },
    ...I.layers.map((l, i) => {
      const perMsf = priced[i]?.result.summary.find((x) => x.label === "$/MSF")?.value;
      return {
        label: customLaminationLayerLabel(i),
        value: `${laminationBoardText(l, ctx)}${l.twoSheets ? " · 2 sheets a piece" : ""}${machineText(l)}${perMsf ? ` · ${perMsf}` : ""}`,
      };
    }),
    {
      label: "Laminating",
      value: `${joins} ${joins === 1 ? "join" : "joins"} · ${laminatingText(I.lam, " a join", "")}`,
    },
  ];
  return laminationResult(priced, columns, rows, summary, warnings);
};

const machineText = (l: CustomLaminationLayer) =>
  l.machine === "none" ? "" : ` · ${CUSTOM_LAMINATION_MACHINES[l.machine]}`;

const layerSheets = (I: CustomLaminationInputs, i: number, sheets: ReadonlyArray<OrderSheet>) =>
  sheets.map((s) =>
    relabelLaminationSheet(
      { ...s, label: I.layers[i]?.stockSheet ? "Stock sheet" : "Blank" },
      `layer${i}`,
      customLaminationLayerLabel(i),
    ),
  );

/** The outside face, and its print when it has any: no other layer is printed. */
const faceOf = (I: CustomLaminationInputs) => {
  const face = I.layers[0] as CustomLaminationLayer;
  const print = face.machine === "jumboprint" ? face.print : null;
  return { face, print, colours: print ? printColours(print) : 0 };
};

const describe = (I: CustomLaminationInputs, ctx: QuotingContext): QuoteDescription => {
  const { print, colours } = faceOf(I);
  const labels = I.layers.map((l) => ctx.board.label(l.board) || "—");
  return {
    title: `Laminated ${I.layers.length}-layer sheet ${blankText(I)}`,
    dims: null,
    dimsAre: null,
    lines: [
      `Laminated sheet · ${blankText(I)} in · ${I.layers.length} layers`,
      ...I.layers.map(
        (l, i) =>
          `${customLaminationLayerLabel(i)}: ${labels[i]}${l.boardSupplied ? ", supplied by you" : ""}${l.twoSheets ? ", in two sheets" : ""}${i === 0 && print ? `, printed ${coloursText(colours, print.inks)}` : ""}`,
      ),
      "Laminated together",
    ],
    boardLabel: labels.join(" / "),
    colours,
    ...(print?.inks ? { inks: print.inks } : {}),
  };
};

/** "2 and 3", "2, 3 and 4". */
const listText = (n: ReadonlyArray<number>) => `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;

const toSpec = (I: CustomLaminationInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const q = num(column.qty);
  const made = laminationMade(I, q);
  const d = describe(I, ctx);
  const { face, print, colours } = faceOf(I);
  const layers = priceLayers(I, [made], ctx).map((p, i) => {
    const layer = I.layers[i] as CustomLaminationLayer;
    const label = customLaminationLayerLabel(i);
    const spec = p.toSpec(p.columns[0] as CalcColumn);
    const sheets = layerSheets(I, i, spec.sheets);
    const sheet = sheets[0];
    const notes = [`${label}: ${laminationBoardText(layer, ctx)}${machineText(layer)}`];
    if (sheet && sheet.sheets > 0)
      notes.push(laminationOrderText(sheet, layer.stockSheet !== null));
    // What makes a layer the same item as another; only the outside face is printed.
    const sameAs = JSON.stringify({ ...layer, print: i === 0 ? print : null });
    return { layer, label, spec, sheets, notes, sameAs, geometry: p.geometry };
  });
  const pieces = layers.flatMap(
    ({ layer, label, spec, notes, sameAs, geometry }, i): ReadonlyArray<SpecPieceDraft> => {
      // Layers bought and cut the same way are one item, several to a unit, so they are one job.
      const alike = layers.flatMap((other, j) => (other.sameAs === sameAs ? [j + 1] : []));
      if (alike[0] !== i + 1) return [];
      const pieceLabel = alike.length > 1 ? `Layers ${listText(alike)}` : label;
      const floorNotes = [
        ...(layer.boardSupplied ? [suppliedBoardNote(ctx.board.label(layer.board))] : []),
        ...(spec.route.length === 0 ? [BOUGHT_TO_SIZE] : []),
      ];
      return [
        {
          key: `layer${i}`,
          label: pieceLabel,
          description: `${pieceLabel} for ${d.title}`,
          perUnit: geometry.blanks * alike.length,
          blankWidthIn: geometry.blank.w,
          blankLengthIn: geometry.blank.l,
          numberUp: geometry.orderLine.up,
          ...laminationSheetOf(spec, geometry.blank),
          dieCut: false,
          ...(i === 0 && print
            ? { print: { colours, ...(print.inks ? { inks: print.inks } : {}) } }
            : {}),
          board: layer.boardSupplied ? null : layer.board,
          boardLabel: laminationBoardText(layer, ctx),
          // A piece an hour, as the layer's own item counts them.
          route: spec.route.map((r) => ({
            ...r,
            label: `${pieceLabel}: ${r.label}`,
            runPerHour: r.runPerHour * geometry.blanks,
          })),
          jobNotes: [
            `${pieceLabel} of ${I.layers.length}: ${d.title}`,
            ...(alike.length > 1 ? [`${alike.length} the same, each:`] : []),
            ...notes,
          ],
          ...(floorNotes.length > 0 ? { floorNotes } : {}),
        },
      ];
    },
  );
  const laminate = I.layers
    .slice(1)
    .map((_, j) => laminatorStep(I.lam, `layer ${j + 2} to layer ${j + 1}`, I.layers, ctx));
  const W = num(I.blankW);
  const L = num(I.blankL);
  return {
    style: "Laminated",
    description: [d.title, ...d.lines.slice(1)].join(", "),
    // A flat sheet: its size is its blank's.
    lengthIn: L,
    widthIn: W,
    depthIn: 0,
    blankWidthIn: W,
    blankLengthIn: L,
    numberUp: 1,
    ...(W > 0 && L > 0 ? { orderedSheet: { widthIn: W, lengthIn: L, custom: true } } : {}),
    dieCut: false,
    printed: print !== null,
    colours,
    ...(print?.inks ? { inks: print.inks } : {}),
    board: face.boardSupplied ? null : face.board,
    ...(face.boardSupplied ? { suppliedBoard: face.board } : {}),
    boardLabel: ctx.board.label(face.board),
    route: [
      ...layers.flatMap(({ label, spec }) =>
        spec.route.map((r) => ({ ...r, label: `${label}: ${r.label}` })),
      ),
      ...laminate,
    ],
    sheets: layers.flatMap((l) => l.sheets),
    jobNotes: [
      `${d.title} · ${intText(q)} good pieces (${intText(made)} made, ${num(I.lam.spoilPct)}% spoilage)`,
      ...layers.flatMap(({ notes }) => notes.map((x, n) => (n === 0 ? x : `  ${x}`))),
      `Laminate: ${laminate.length} ${laminate.length === 1 ? "pass" : "passes"}, glue at the laminator, ${num(I.lam.crew)} people, set-up ${num(I.lam.setupMin)} min each`,
    ],
    joint: "none",
    closure: "none",
    ...(print ? { printMethod: "flexo" as const } : {}),
    kit: { pieces, route: laminate },
  };
};

/** Custom laminated: any number of flat layers cut to one blank. Rates key "lamination". */
export const customLaminationEngine: QuoteEngine<CustomLaminationInputs> = {
  id: "custom_lamination",
  title: "Custom laminated",
  sub: "Flat sheets cut to one blank, as many layers as you need",
  group: "Laminated & kitted",
  order: 95,
  ratesKey: "lamination",
  columnModes: ["qty"],
  unit: "pieces",
  defaults,
  normalize,
  atTodaysRates: laminationAtTodaysRates,
  calc,
  describe,
  toSpec,
  defaultRates: () => clone(LAMINATION_DEFAULT_RATES),
  rates: laminationRates,
};
