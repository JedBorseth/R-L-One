import type { BoardSpec } from "../../Quote.ts";
import { CUSTOMER_BOARD_TEXT, INSERT_CHARGE_TEXT } from "../board.ts";
import {
  breakGp,
  clone,
  columnLabel,
  gpByColIfAny,
  inchesText,
  intText,
  marginOf,
  normalizeColumns,
  num,
  numOr,
} from "../common.ts";
import { setupFiguresPart } from "../copied-rates.ts";
import { oneTimeAmountText, oneTimeCharge } from "../one-time.ts";
import { BOUGHT_TO_SIZE, suppliedBoardNote } from "../route-notes.ts";
import type {
  CalcColumn,
  CalcResult,
  CalcRow,
  OneTimeCharge,
  OrderSheet,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
  SpecDraft,
  SpecPieceDraft,
  SpecRouteDraft,
} from "../types.ts";
import { carriedParts, materialPartRows } from "./boxes/material-parts.ts";
import { coloursText, normalizePrint, printColours } from "./boxes/print.ts";
import {
  type BoxesInputs,
  type PieceStockSheet,
  type PricedPiece,
  priceFlatPiece,
  readPieceStockSheet,
} from "./boxes.ts";
import {
  LAMINATION_DEFAULT_RATES,
  type LaminationLam,
  type LaminationRateTable,
  laminationAtTodaysRates,
  laminationLamOf,
  laminationPieceFlags,
  laminationRates,
  laminatorRuns,
  newLaminationBoard,
  normalizeLaminationBoard,
  normalizeLaminationLam,
  relabelLaminationSheet,
} from "./lamination.ts";
import type { LaminationDieCutInputs } from "./lamination-die-cut.ts";
import type { LaminationSheetType } from "./lamination-die-sheet.ts";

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

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const div = (a: number, b: number) => (b && Number.isFinite(b) ? a / b : 0);
const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const money = (v: number) => `$${money2Format.format(v)}`;
const sqftFormat = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 3 });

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

const MACHINES: ReadonlyArray<CustomLaminationMachine> = ["none", "aopack", "jumbo", "jumboprint"];

const normalizeLayer = (raw: unknown, i: number): CustomLaminationLayer => {
  const d = newCustomLaminationLayer();
  const o = isRecord(raw) ? raw : {};
  const machine = MACHINES.find((m) => m === o.machine) ?? d.machine;
  const ov = numOr(o.msfOverride, 0);
  return {
    board: normalizeLaminationBoard(o.board, d.board),
    msfOverride: ov > 0 ? ov : null,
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

// ---------------------------------------------------------------------------------------
// Pricing

const joinsOf = (I: CustomLaminationInputs) => Math.max(0, I.layers.length - 1);

const madeOf = (I: CustomLaminationInputs) => {
  const spoil = Math.max(0, num(I.lam.spoilPct)) / 100;
  return (q: number) => Math.ceil(q * (1 + spoil) - 1e-9);
};

const quantities = (I: CustomLaminationInputs) =>
  [...new Set(I.columns.values.map((x) => Math.round(num(x))).filter((x) => x > 0))].sort(
    (a, b) => a - b,
  );

/** Every layer priced as a flat piece cut to the blank, at the made quantities. */
const priceLayers = (
  I: CustomLaminationInputs,
  made: ReadonlyArray<number>,
  ctx: QuotingContext,
): ReadonlyArray<PricedPiece> =>
  I.layers.map((l, i) =>
    priceFlatPiece(
      {
        board: l.board,
        W: num(I.blankW),
        L: num(I.blankL),
        machine: i > 0 && l.machine === "jumboprint" ? "jumbo" : l.machine,
        print: l.print,
        msfOverride: l.msfOverride,
        stockSheet: l.stockSheet,
        ...laminationPieceFlags(l),
      },
      made,
      ctx,
    ),
  );

const blankText = (I: CustomLaminationInputs) =>
  `${inchesText(num(I.blankW))} × ${inchesText(num(I.blankL))}`;

const calc = (I: CustomLaminationInputs, ctx: QuotingContext): CalcResult => {
  const L = I.lam;
  const warnings: Array<string> = [];
  const qtys = quantities(I);
  const runQ = madeOf(I);
  const priced = priceLayers(I, qtys.map(runQ), ctx);
  priced.forEach((p, i) => {
    for (const w of p.result.warnings) {
      if (/small runs/i.test(w) || /work out the blank/i.test(w)) continue;
      warnings.push(`${customLaminationLayerLabel(i)}: ${w}`);
    }
  });
  const blankSqft = (num(I.blankW) * num(I.blankL)) / 144;
  if (!(blankSqft > 0)) warnings.push("Enter the blank width and length to price the layers.");
  const joins = joinsOf(I);
  const crewRate = num(L.crew) * num(L.ratePerPerson);
  const runs = joins * laminatorRuns(I.layers);

  const columns: Array<CalcColumn> = qtys.map((q, ci) => {
    const made = runQ(q);
    const f = q > 0 ? made / q : 1;
    const layerCols = priced.map((p) => p.columns[ci]);
    const layerValues: Record<string, number> = {};
    let layersCost = 0;
    let printAdd = 0;
    let layerHrs = 0;
    layerCols.forEach((c, i) => {
      const v = num(c?.costPerPc) * f;
      const insert = num(c?.values.insertCharge) * f;
      layerValues[`layer${i}`] = v - insert;
      if (insert > 0) layerValues[`layer${i}Insert`] = insert;
      layersCost += v;
      printAdd += num(c?.values.printAdd) * f;
      layerHrs += num(c?.labourHrs);
    });
    const lamSetup = q > 0 ? (joins * (num(L.setupMin) / 60) * crewRate) / q : 0;
    const lamRun = runs * div(crewRate, num(L.speed)) * f;
    const glue = joins * (blankSqft / 1000) * num(L.adhesivePerMSF) * f;
    const cost = layersCost + lamSetup + lamRun + glue;
    const m = Math.min(0.95, Math.max(0, num(breakGp(I.gpByCol, `q${q}`, num(I.marginPct))) / 100));
    const price = q > 0 ? cost / (1 - m) + printAdd : 0;
    const labourHrs =
      (q > 0 ? (joins * num(L.setupMin)) / 60 + runs * div(made, num(L.speed)) : 0) * num(L.crew) +
      layerHrs;
    const unpriced = layerCols.findIndex((c) => c?.unpriced !== undefined);
    return {
      key: `q${q}`,
      label: columnLabel("qty", q),
      qty: q,
      sqft: null,
      msf: null,
      costPerPc: cost,
      pricePerPc: price,
      total: price * q,
      marginPct: marginOf(price, cost),
      gpPct: m * 100,
      labourHrs,
      values: {
        made,
        ...layerValues,
        lamSetup,
        lamRun,
        glue,
        costShown: cost,
        marginShown: m * 100,
        printAdd,
        sell: price,
        orderTotal: price * q,
        labourHrs,
        // Hints for the form (no rows): each layer's board MSF at this column.
        ...Object.assign({}, ...layerCols.map((c, i) => carriedParts(c, `layer${i}Board`, f))),
        ...Object.fromEntries(
          layerCols.flatMap((c, i) => [
            [`layer${i}Msf`, c?.msf ?? null],
            [`layer${i}Rule`, c?.values.boardRule ?? null],
            [`layer${i}Board`, num(c?.values.material) * f],
          ]),
        ),
      },
      orderSheets: layerCols.flatMap((c, i) =>
        (c?.orderSheets ?? []).map((s) =>
          relabelLaminationSheet(
            { ...s, label: I.layers[i]?.stockSheet ? "Stock sheet" : "Blank" },
            `layer${i}`,
            customLaminationLayerLabel(i),
          ),
        ),
      ),
      ...(unpriced >= 0
        ? {
            unpriced: `${customLaminationLayerLabel(unpriced).toLowerCase()}: ${layerCols[unpriced]?.unpriced}`,
          }
        : {}),
    };
  });

  const rows: Array<CalcRow> = [
    { key: "made", label: "Pieces made (incl. spoilage)", fmt: "int", section: "Quantity" },
    ...I.layers.flatMap(
      (l, i): ReadonlyArray<CalcRow> => [
        {
          key: `layer${i}`,
          label: `${customLaminationLayerLabel(i)}${l.machine === "none" ? " — board" : ` — board and ${CUSTOM_LAMINATION_MACHINES[l.machine]}`}`,
          fmt: "money4",
          ...(i === 0 ? { section: "Layers" } : {}),
        },
        ...materialPartRows(columns, `layer${i}Board`, customLaminationLayerLabel(i)),
        ...(columns.some((c) => c.values[`layer${i}Rule`])
          ? [
              {
                key: `layer${i}Rule`,
                label: `${customLaminationLayerLabel(i)} — small-run board price`,
                fmt: "text" as const,
              },
            ]
          : []),
        ...(columns.some((c) => c.values[`layer${i}Insert`])
          ? [
              {
                key: `layer${i}Insert`,
                label: `${customLaminationLayerLabel(i)} — ${INSERT_CHARGE_TEXT.toLowerCase()}`,
                fmt: "money4" as const,
              },
            ]
          : []),
      ],
    ),
    { key: "lamSetup", label: "Laminator set-up", fmt: "money4", section: "Laminating" },
    { key: "lamRun", label: "Laminating", fmt: "money4" },
    { key: "glue", label: "Glue", fmt: "money4" },
    { key: "costShown", label: "Total cost / pc", fmt: "money4", strong: true, section: "Price" },
    { key: "marginShown", label: "Margin", fmt: "pct" },
  ];
  if (columns.some((c) => num(c.values.printAdd) > 0)) {
    rows.push({ key: "printAdd", label: "Print add-on", fmt: "money4" });
  }
  rows.push(
    { key: "sell", label: "Selling price", fmt: "money4", strong: true },
    { key: "orderTotal", label: "Total $", fmt: "money" },
    { key: "labourHrs", label: "Labour hrs", fmt: "num", hint: "Person-hours" },
  );

  const summary: Array<{ label: string; value: string }> = [
    {
      label: "Blank",
      value: `${blankText(I)} in · ${sqftFormat.format(blankSqft)} sq ft, every layer`,
    },
  ];
  priced.forEach((p, i) => {
    const l = I.layers[i];
    if (!l) return;
    const per = p.result.summary.find((x) => x.label === "$/MSF")?.value ?? "";
    summary.push({
      label: customLaminationLayerLabel(i),
      value: `${ctx.board.label(l.board) || "—"}${l.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}${l.twoSheets ? " · 2 sheets a piece" : ""}${l.machine === "none" ? "" : ` · ${CUSTOM_LAMINATION_MACHINES[l.machine]}`}${per ? ` · ${per}` : ""}`,
    });
  });
  summary.push({
    label: "Laminating",
    value: `${joins} ${joins === 1 ? "join" : "joins"} · ${num(L.crew)} people × ${money(num(L.ratePerPerson))}/hr · set-up ${num(L.setupMin)} min a join · ${intText(num(L.speed))} pcs/hr · glue ${money(num(L.adhesivePerMSF))}/MSF · spoilage ${num(L.spoilPct)}%`,
  });
  const plateCharges = priced.flatMap((p) => p.result.oneTime).filter((x) => x.kind === "plates");
  const oneTime: Array<OneTimeCharge> = [
    ...oneTimeCharge(
      { key: "plates", label: "Printing plates", kind: "plates" },
      plateCharges.reduce((a, x) => a + x.amount, 0),
      plateCharges.some((x) => x.toConfirm),
      plateCharges[0]?.status,
    ),
  ];
  for (const p of oneTime) summary.push({ label: "Printing plates", value: oneTimeAmountText(p) });
  return {
    columns,
    rows,
    summary,
    warnings: [...new Set(warnings)],
    nearBreaks: [],
    oneTime,
    alternatives: [],
  };
};

// ---------------------------------------------------------------------------------------
// Describe and spec

const printedOf = (I: CustomLaminationInputs) => I.layers[0]?.machine === "jumboprint";

const describe = (I: CustomLaminationInputs, ctx: QuotingContext): QuoteDescription => {
  const n = I.layers.length;
  const first = I.layers[0];
  const printed = printedOf(I) && first !== undefined;
  const colours = first && printed ? printColours(first.print) : 0;
  const labels = I.layers.map((l) => ctx.board.label(l.board) || "—");
  return {
    title: `Laminated ${n}-layer sheet ${blankText(I)}`,
    dims: null,
    dimsAre: null,
    lines: [
      `Laminated sheet · ${blankText(I)} in · ${n} layers`,
      ...labels.map(
        (b, i) =>
          `${customLaminationLayerLabel(i)}: ${b}${I.layers[i]?.boardSupplied ? ", supplied by you" : ""}${I.layers[i]?.twoSheets ? ", in two sheets" : ""}${i === 0 && printed && first ? `, printed ${coloursText(colours, first.print.inks)}` : ""}`,
      ),
      "Laminated together",
    ],
    boardLabel: labels.join(" / "),
    colours,
    ...(printed && first?.print.inks ? { inks: first.print.inks } : {}),
  };
};

/** "2 and 3", "2, 3 and 4". */
const listText = (n: ReadonlyArray<number>) =>
  n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;

/** What makes a layer the same item as another: its board, sheet, machine and print. */
const layerKey = (I: CustomLaminationInputs, layer: CustomLaminationLayer, i: number) =>
  JSON.stringify([
    layer.board,
    layer.msfOverride,
    layer.machine,
    layer.stockSheet,
    layer.twoSheets === true,
    layer.boardSupplied === true,
    // Only the outside face is printed.
    i === 0 && printedOf(I) ? layer.print : null,
  ]);

const toSpec = (I: CustomLaminationInputs, column: CalcColumn, ctx: QuotingContext): SpecDraft => {
  const R: LaminationRateTable = laminationRates(ctx);
  const q = num(column.qty);
  const made = madeOf(I)(q);
  const priced = priceLayers(I, [made], ctx);
  const d = describe(I, ctx);
  const route: Array<SpecRouteDraft> = [];
  const sheets: Array<OrderSheet> = [];
  const notes: Array<string> = [
    `${d.title} · ${intText(q)} good pieces (${intText(made)} made, ${num(I.lam.spoilPct)}% spoilage)`,
  ];
  const pieces: Array<SpecPieceDraft> = [];
  const W = num(I.blankW);
  const L = num(I.blankL);
  // Layers bought and cut the same way are one item, several to a unit, so they are one job.
  const sameAs = I.layers.map((layer, i) => {
    const key = layerKey(I, layer, i);
    return I.layers.findIndex((other, j) => layerKey(I, other, j) === key);
  });
  priced.forEach((p, i) => {
    const col = p.columns[0];
    const layer = I.layers[i];
    if (!col || !layer) return;
    const alike = sameAs.flatMap((first, j) => (first === i ? [j + 1] : []));
    const label = customLaminationLayerLabel(i);
    const s = p.toSpec(col);
    const steps = s.route.map((r) => ({ ...r, label: `${label}: ${r.label}` }));
    route.push(...steps);
    const layerSheets = s.sheets.map((x) =>
      relabelLaminationSheet(
        { ...x, label: layer.stockSheet ? "Stock sheet" : "Blank" },
        `layer${i}`,
        label,
      ),
    );
    sheets.push(...layerSheets);
    const boardLabel = `${ctx.board.label(layer.board)}${layer.boardSupplied ? ` (${CUSTOMER_BOARD_TEXT})` : ""}`;
    const blank = p.geometry.blank;
    const sheet = layerSheets[0];
    const layerNotes = [
      `${label}: ${boardLabel || "—"}${layer.machine === "none" ? "" : ` · ${CUSTOM_LAMINATION_MACHINES[layer.machine]}`}`,
      ...(sheet && sheet.sheets > 0
        ? [
            `${layer.stockSheet ? "Cut from stock" : "Order"}: ${intText(sheet.sheets)} sheets ${inchesText(sheet.sheetW)} × ${inchesText(sheet.sheetL)} in${sheet.up > 1 ? `, ${sheet.up} up` : ""}${sheet.oversPct > 0 ? ` (${intText(sheet.sheetsNet)} + ${sheet.oversPct}% overs)` : ""}`,
          ]
        : []),
    ];
    notes.push(layerNotes[0] ?? label, ...layerNotes.slice(1).map((x) => `  ${x}`));
    if (sameAs[i] !== i) return;
    const pieceLabel = alike.length > 1 ? `Layers ${listText(alike)}` : label;
    pieces.push({
      key: `layer${i}`,
      label: pieceLabel,
      description: `${pieceLabel} for ${d.title}`,
      perUnit: p.geometry.blanks * alike.length,
      blankWidthIn: blank.w,
      blankLengthIn: blank.l,
      numberUp: p.geometry.orderLine.up,
      ...(s.stockSheet && s.orderedSheet
        ? {
            stockSheet: s.stockSheet,
            orderedSheet: s.orderedSheet,
            ...(s.layout ? { layout: s.layout } : {}),
          }
        : blank.w > 0 && blank.l > 0
          ? { orderedSheet: { widthIn: blank.w, lengthIn: blank.l, custom: true } }
          : {}),
      dieCut: false,
      // Only the outside face is printed.
      ...(i === 0 && printedOf(I)
        ? {
            print: {
              colours: printColours(layer.print),
              ...(layer.print.inks ? { inks: layer.print.inks } : {}),
            },
          }
        : {}),
      board: layer.boardSupplied ? null : layer.board,
      boardLabel: boardLabel || null,
      // A piece an hour, as the layer's own item counts them.
      route: s.route.map((r) => ({
        ...r,
        label: `${pieceLabel}: ${r.label}`,
        runPerHour: r.runPerHour * p.geometry.blanks,
      })),
      jobNotes: [
        `${pieceLabel} of ${I.layers.length}: ${d.title}`,
        ...(alike.length > 1 ? [`${alike.length} the same, each:`] : []),
        ...layerNotes,
      ],
      ...(s.route.length === 0 || layer.boardSupplied
        ? {
            floorNotes: [
              ...(layer.boardSupplied ? [suppliedBoardNote(ctx.board.label(layer.board))] : []),
              ...(s.route.length === 0 ? [BOUGHT_TO_SIZE] : []),
            ],
          }
        : {}),
    });
  });
  const joins = joinsOf(I);
  const laminate: Array<SpecRouteDraft> = Array.from({ length: joins }, (_, j) => ({
    machineKey: "laminator",
    label: `Laminate layer ${j + 2} to layer ${j + 1} (${num(I.lam.crew)} people, glue at lamination)`,
    setupMinutes: num(I.lam.setupMin),
    runPerHour: num(I.lam.speed) / laminatorRuns(I.layers),
    basis: "pieces" as const,
    operators: Math.max(1, num(I.lam.crew)),
    machineCode: R.machineCode,
  }));
  route.push(...laminate);
  notes.push(
    `Laminate: ${joins} ${joins === 1 ? "pass" : "passes"}, glue at the laminator, ${num(I.lam.crew)} people, set-up ${num(I.lam.setupMin)} min each`,
  );
  const first = I.layers[0];
  const printed = printedOf(I) && first !== undefined;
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
    printed,
    colours: printed && first ? printColours(first.print) : 0,
    ...(printed && first?.print.inks ? { inks: first.print.inks } : {}),
    board: first && !first.boardSupplied ? first.board : null,
    ...(first?.boardSupplied ? { suppliedBoard: first.board } : {}),
    boardLabel: first ? ctx.board.label(first.board) : null,
    route,
    sheets,
    jobNotes: notes,
    joint: "none",
    closure: "none",
    ...(printed ? { printMethod: "flexo" as const } : {}),
    ...(I.layers.length >= 2 && pieces.length > 0 ? { kit: { pieces, route: laminate } } : {}),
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
