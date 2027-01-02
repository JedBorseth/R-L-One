import type { QuoteTypeId } from "../Quote.ts";
import { type CheaperQuantity, cheaperQuantities } from "./cheaper-more.ts";
import {
  applyMinimumPerBreak,
  emptyResult,
  num,
  soldOtherPrice,
  withOtherPrice,
} from "./common.ts";
import { withHourlyRate } from "./hourly.ts";
import { withJobPrint } from "./job-print.ts";
import { withMsfBands } from "./msf-bands.ts";
import { withOneTimeCharges } from "./one-time.ts";
import { withOrderMinimum } from "./order-minimum.ts";
import { fitsInRows, overDie, overLayout, withOverLayout } from "./over-layout.ts";
import { withPiecesPerPallet } from "./pallet-quantity.ts";
import { withPriceExtras } from "./price-extras.ts";
import { withBoardNearBreaks } from "./quote-boards.ts";
import { DIE_CUTTERS } from "./types/boxes/geometry.ts";
import {
  type BoxesInputs,
  boxesRatesOf,
  boxGeometry,
  boxOverLayout,
  type DieCutter,
  type DieSheet,
  diecutEngine,
  numberOutOf,
  padEngine,
  slottedEngine,
  specialtyEngine,
  trayEngine,
  withNumberOut,
  withSheetSize,
  wrapEngine,
} from "./types/boxes.ts";
import { customEngine, customOverLayout, customRates } from "./types/custom.ts";
import { customLaminationEngine, customLaminationSheetType } from "./types/custom-lamination.ts";
import { withBlankFit, withCutterFit } from "./types/cutter-fit.ts";
import { RATED_CUTTERS, withCutterRate } from "./types/cutter-rates.ts";
import { type DieProcess, withDieProcesses } from "./types/die-processes.ts";
import { kittingEngine } from "./types/kitting.ts";
import { laminationEngine, laminationSheetType } from "./types/lamination.ts";
import {
  type LaminationDieCutInputs,
  laminationNumberOut,
  withLaminationDieCut,
} from "./types/lamination-die-cut.ts";
import type { LaminationSheetType } from "./types/lamination-die-sheet.ts";
import { type LaminationGluingInputs, withLaminationGluing } from "./types/lamination-gluing.ts";
import {
  PARTITION_DIE_CUTTERS,
  type PartitionInputs,
  partitionEngine,
  partitionMachinesOn,
  partitionOverLayout,
  partitionRates,
  withOtherAssembly,
} from "./types/partition.ts";
import { sheeterEngine } from "./types/sheeter.ts";
import { withPadPrice } from "./types/sheeter-as-pad.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  QuoteDescription,
  QuoteEngine,
  QuotingContext,
} from "./types.ts";
import { withZoneFreight } from "./zone-freight.ts";

export * from "./board.ts";
export * from "./board-breaks.ts";
export * from "./board-list.ts";
export * from "./change-type.ts";
export * from "./cheaper-more.ts";
export * from "./common.ts";
export * from "./converted-item.ts";
export * from "./copied-rates.ts";
export * from "./hourly.ts";
export * from "./item-rebuild.ts";
export * from "./job-print.ts";
export * from "./join.ts";
export * from "./liner-upgrades.ts";
export * from "./machine-rates.ts";
export * from "./msf-bands.ts";
export * from "./new-tooling.ts";
export * from "./one-time.ts";
export * from "./over-layout.ts";
export * from "./paid-tooling.ts";
export * from "./pallet.ts";
export * from "./pallet-quantity.ts";
export * from "./pallet-type.ts";
export * from "./price-extras.ts";
export * from "./quote-boards.ts";
export * from "./quote-doubts.ts";
export * from "./quote-size.ts";
export * from "./rate-extras.ts";
export * from "./route-machines.ts";
export * from "./route-notes.ts";
export * from "./saved-prices.ts";
export * from "./spec-costing.ts";
export * from "./stock-grades.ts";
export * from "./stock-sheet-prices.ts";
export * from "./stock-sheets.ts";
export * from "./typed-prices.ts";
export * from "./types/boxes.ts";
export * from "./types/custom.ts";
export * from "./types/custom-centres.ts";
export * from "./types/custom-lamination.ts";
export { FITS_MACHINES } from "./types/cutter-fit.ts";
export * from "./types/cutter-rates.ts";
export * from "./types/die-processes.ts";
export * from "./types/kitting.ts";
export * from "./types/lamination.ts";
export * from "./types/lamination-die-cut.ts";
export * from "./types/lamination-die-sheet.ts";
export * from "./types/lamination-gluing.ts";
export * from "./types/partition.ts";
export * from "./types/sheeter.ts";
export type * from "./types.ts";
export * from "./won-note.ts";
export * from "./zone-freight.ts";

/**
 * What every quote type takes beside its own fields: plates, dies and tooling billed once, the
 * extras in the unit price (handholes, count & band, outside work, bought-in parts), and delivery
 * freight from the rate card.
 */
const priced = <I extends BaseInputs>(engine: QuoteEngine<I>) => pricedFrom(() => 0, engine);

/** The same with a minimum order charge, on the price with the extras in it. */
const pricedFrom = <I extends BaseInputs>(
  minimumOf: (ctx: QuotingContext) => number,
  engine: QuoteEngine<I>,
) => withZoneFreight(withOneTimeCharges(withOrderMinimum(withPriceExtras(engine), minimumOf)));

/** A box type whose number a sheet can be typed. */
const boxTyped = (engine: QuoteEngine<BoxesInputs>) => withOverLayout(engine, boxOverLayout);

const boxHourly = (engine: QuoteEngine<BoxesInputs>) =>
  withHourlyRate(engine, (col) => num(col.values.material) + num(col.values.insertCharge));

/** A box made on the machines ticked, with whether its blank goes through them. */
const fittedBox = (engine: QuoteEngine<BoxesInputs>) =>
  withBlankFit(
    engine,
    (inputs, ctx) =>
      boxesRatesOf(ctx)
        .machines.filter((m) => inputs.machines[m.key])
        .map((m) => ({ label: m.label, code: m.machineCode })),
    (inputs, ctx) => boxGeometry(inputs, boxesRatesOf(ctx), ctx.settings, "").blank,
  );

/**
 * A process's own number out and sheet on a quote with a finished size and trim: the die laid out
 * for that many, its trim what the sheet leaves. null when it says neither, or the die does not
 * fit the sheet typed.
 */
const dieSheetOnProcess = (
  sheet: DieSheet,
  piece: { readonly w: number; readonly l: number },
  p: DieProcess,
  ctx: QuotingContext,
): DieSheet | null => {
  if (!(p.up || p.sheetW)) return null;
  const R = boxesRatesOf(ctx);
  const next = p.up ? withNumberOut(sheet, p.up, piece) : sheet;
  return p.sheetW && p.sheetL
    ? withSheetSize(next, piece, { sheetW: p.sheetW, sheetL: p.sheetL }, R.dcGutter)
    : next;
};

/** Die cut boxes on a process: its cutter, stripping and die, on its own sheet when it has one. */
const boxCutterCode = (cutter: DieCutter, ctx: QuotingContext) =>
  boxesRatesOf(ctx).machines.find((m) => m.key === cutter)?.machineCode;
const fittedDieCut = withCutterRate(
  withCutterFit(boxTyped(diecutEngine), (inputs) => inputs.dcMachine, boxCutterCode),
  "Boxes",
  (inputs) => [inputs.dcMachine],
);
const dieCutBoxes = withDieProcesses<BoxesInputs>(fittedDieCut, {
  isDieCut: () => true,
  cutters: DIE_CUTTERS,
  on: (inputs, p, ctx) => {
    const line = inputs.orderSheets[0];
    const own = p.sheetW && p.sheetL ? { sheetW: p.sheetW, sheetL: p.sheetL } : null;
    const run = { ...inputs, dcMachine: p.machine, stripDiff: p.stripDiff, die: p.die };
    const piece = boxGeometry(inputs, boxesRatesOf(ctx), ctx.settings, "").blank;
    const dieSheet = inputs.dieSheet && dieSheetOnProcess(inputs.dieSheet, piece, p, ctx);
    if (dieSheet) {
      const mode = own ? "custom" : inputs.padSheet.mode;
      return { ...run, dieSheet, padSheet: { ...inputs.padSheet, mode } };
    }
    return {
      ...run,
      ...((own || p.up) && line
        ? {
            padSheet: { ...inputs.padSheet, mode: "manual" as const },
            orderSheets: [{ ...line, ...own, auto: false, up: p.up ?? line.up }],
          }
        : {}),
    };
  },
});

const fittedPartitions = withCutterRate(
  withCutterFit<PartitionInputs>(
    withOverLayout(partitionEngine, partitionOverLayout),
    (inputs) => (partitionMachinesOn(inputs)[inputs.dcMachine] ? inputs.dcMachine : null),
    (cutter, ctx) => (cutter === "jumbo" ? null : partitionRates(ctx).machines[cutter].machineCode),
  ),
  "Partitions",
  (inputs) => (partitionMachinesOn(inputs)[inputs.dcMachine] ? [inputs.dcMachine] : []),
);

/** The die cutters a Custom quote's operations run on, of those its own rate table prices. */
const customCutters = (inputs: {
  readonly ops: ReadonlyArray<{ readonly workcenterId: string }>;
}) => RATED_CUTTERS.filter((cutter) => inputs.ops.some((op) => op.workcenterId === `wc_${cutter}`));
const partitions = withDieProcesses<PartitionInputs>(fittedPartitions, {
  isDieCut: (inputs) => partitionMachinesOn(inputs)[inputs.dcMachine],
  cutters: PARTITION_DIE_CUTTERS,
  on: (inputs, p) => {
    const { dieToConfirm: _, dieStatus: __, dieRef: ___, ...rest } = inputs;
    const { cutting } = rest;
    return {
      ...rest,
      dcMachine: PARTITION_DIE_CUTTERS.find((m) => m === p.machine) ?? "rotary",
      strip: p.stripDiff > 0,
      stripDiff: Math.min(3, Math.max(1, p.stripDiff)),
      // One charge for its dies, however many it takes.
      dieCost: p.die.cost,
      ...(p.die.toConfirm ? { dieToConfirm: true as const } : {}),
      ...(p.die.status ? { dieStatus: p.die.status } : {}),
      ...(p.die.number ? { dieRef: p.die.number } : {}),
      ...(p.up ? { sheet: { ...rest.sheet, sets: p.up } } : {}),
      ...(cutting
        ? {
            cutting: {
              method: cutting.method,
              together: cutting.together,
              dieTrim: cutting.dieTrim,
              dies: cutting.dies,
              die2Cost: 0,
            },
          }
        : {}),
    };
  },
});

/** The quote's die sheet with a process's own number out and sheet; none when it has none. */
const laminatedSheetOnProcess = (
  sheet: DieSheet | undefined,
  piece: { readonly w: number; readonly l: number } | null,
  p: DieProcess,
  ctx: QuotingContext,
): { readonly sheet?: DieSheet } => {
  if (!sheet) return {};
  const laid = piece && dieSheetOnProcess(sheet, piece, p, ctx);
  if (laid) return { sheet: laid };
  if (!(piece && p.sheetW && p.sheetL)) return { sheet };
  // A sheet too small for the pieces laid side by side: it is the one bought all the same.
  const next = p.up ? withNumberOut(sheet, p.up, piece) : sheet;
  return {
    sheet: { ...next, finishedW: p.sheetW, finishedL: p.sheetL, trimW: 0, trimL: 0 },
  };
};

/** A laminated type: die cut and glued after laminating, with breaks by MSF. */
const laminated = <I extends LaminationDieCutInputs & LaminationGluingInputs>(
  engine: QuoteEngine<I>,
  opts: {
    /** Joints glued on one product: two when it is joined from two sheets. */
    readonly joints: (inputs: I) => number;
    /** The product is a box with a glue tab; left out on a type that has none. */
    readonly hasTab?: (inputs: I) => boolean;
    readonly material: (col: CalcColumn, inputs: I) => number;
    readonly sheet: LaminationSheetType<I>;
  },
) =>
  withPiecesPerPallet(
    priced(
      withMsfBands(
        withBoardNearBreaks(
          withHourlyRate(
            withLaminationGluing(
              withDieProcesses(
                withCutterRate(
                  withCutterFit(
                    withLaminationDieCut(engine, opts.sheet),
                    (inputs) => inputs.dieCut?.machine ?? null,
                    boxCutterCode,
                  ),
                  "Boxes",
                  (inputs) => (inputs.dieCut ? [inputs.dieCut.machine] : []),
                ),
                {
                  isDieCut: (inputs) => inputs.dieCut !== undefined,
                  cutters: DIE_CUTTERS,
                  on: (inputs, p, ctx) => ({
                    ...inputs,
                    dieCut: {
                      machine: p.machine,
                      stripDiff: p.stripDiff,
                      numberOut: p.up ?? (inputs.dieCut ? laminationNumberOut(inputs.dieCut) : 1),
                      ...laminatedSheetOnProcess(
                        inputs.dieCut?.sheet,
                        opts.sheet.piece(inputs),
                        p,
                        ctx,
                      ),
                      die: p.die,
                    },
                  }),
                  over: (inputs, p, ctx) => {
                    const piece = opts.sheet.piece(inputs);
                    const sheet = inputs.dieCut?.sheet;
                    if (!(piece && sheet && p.sheetW && p.sheetL)) return [];
                    const up = p.up ?? numberOutOf(sheet);
                    const on = { w: p.sheetW, l: p.sheetL };
                    return dieSheetOnProcess(sheet, piece, p, ctx)
                      ? overDie("die", "pieces", up, piece, on)
                      : overLayout("die", "pieces", up, fitsInRows(piece, on));
                  },
                },
              ),
              opts.joints,
              opts.hasTab,
            ),
            opts.material,
          ),
        ),
        { missing: "Enter the size and boards to work out how many pieces each MSF takes." },
      ),
    ),
  );

const perPiece = (col: CalcColumn, ...keys: ReadonlyArray<string>) =>
  col.qty > 0 ? keys.reduce((a, k) => a + num(col.values[k]), 0) / col.qty : 0;

/**
 * The quoting engine (docs/quoting.md): one `QuoteEngine` per quote type, pure TypeScript,
 * run by the web app for the live price table and by the server on save.
 */
// biome-ignore lint/suspicious/noExplicitAny: each engine has its own inputs type.
export const QUOTE_ENGINES: Readonly<Record<QuoteTypeId, QuoteEngine<any>>> = {
  slotted: priced(boxHourly(fittedBox(boxTyped(slottedEngine)))),
  pad: priced(
    withJobPrint(boxHourly(boxTyped(padEngine)), (inputs) => inputs.rollStock !== undefined),
  ),
  tray: priced(boxHourly(fittedBox(boxTyped(trayEngine)))),
  wrap: priced(boxHourly(fittedBox(boxTyped(wrapEngine)))),
  specialty: priced(boxHourly(fittedBox(boxTyped(specialtyEngine)))),
  diecut: priced(boxHourly(dieCutBoxes)),
  partition: priced(
    withJobPrint(
      withOtherAssembly(
        // The customer's own material is out of the price already.
        withHourlyRate(partitions, (col, inputs) =>
          inputs.boardSupplied
            ? 0
            : num(col.values.matPart) +
              num(col.values.boardSetupPart) +
              num(col.values.insertCharge),
        ),
      ),
    ),
  ),
  sheeter: withPiecesPerPallet(
    priced(
      withJobPrint(
        withHourlyRate(
          withPadPrice(sheeterEngine, padEngine),
          (col, inputs) =>
            (num(col.values.costSheet) + num(col.values.transportSheet)) *
            (inputs.laminate ? 2 : 1),
        ),
      ),
    ),
  ),
  lamination: laminated(laminationEngine, {
    sheet: laminationSheetType,
    joints: (inputs) => (inputs.outer.twoSheets ? 2 : 1),
    // Quoted by the blank or die cut, the shape has no tab the box formulas know of.
    hasTab: (inputs) =>
      inputs.sizeBy === "inside" && inputs.dieCut === undefined && inputs.outer.glueTab > 0,
    material: (col) =>
      num(col.values.outerBoard) +
      num(col.values.outerInsert) +
      num(col.values.innerBoard) +
      num(col.values.innerInsert) +
      num(col.values.glue),
  }),
  custom_lamination: laminated(customLaminationEngine, {
    sheet: customLaminationSheetType,
    joints: (inputs) => (inputs.layers[0]?.twoSheets ? 2 : 1),
    material: (col, inputs) =>
      inputs.layers.reduce(
        (a, _, i) => a + num(col.values[`layer${i}Board`]) + num(col.values[`layer${i}Insert`]),
        num(col.values.glue),
      ),
  }),
  kitting: withPiecesPerPallet(
    priced(
      withMsfBands(
        withHourlyRate(kittingEngine, (col, inputs) =>
          [
            ...inputs.costs.map((c) => `x_${c.id}`),
            ...(inputs.parts ?? []).map((p) => `p_${p.id}`),
          ].reduce((a, key) => a + num(col.values[key]), 0),
        ),
        {
          sqftPerUnit: (inputs) => num(inputs.boardSqft),
          missing: "Enter the sq ft of board in a kit to price it by MSF.",
        },
      ),
    ),
  ),
  custom: withPiecesPerPallet(
    pricedFrom(
      (ctx) => customRates(ctx).minOrderCharge,
      withMsfBands(
        withBoardNearBreaks(
          withHourlyRate(
            withCutterRate(withOverLayout(customEngine, customOverLayout), "Custom", customCutters),
            (col) =>
              perPiece(
                col,
                "boardCost",
                "insertCharge",
                "extrasCost",
                "toolingCost",
                "freightCost",
              ),
          ),
        ),
        { missing: "Enter a board line's sheet size to work out how many units each MSF takes." },
      ),
    ),
  ),
};

export const quoteEngine = (id: QuoteTypeId): QuoteEngine<BaseInputs> => QUOTE_ENGINES[id];

/** Every quote type, in picker order. */
export const quoteEngines = (): ReadonlyArray<QuoteEngine<BaseInputs>> =>
  Object.values(QUOTE_ENGINES).sort((a, b) => a.order - b.order);

/** Rate tables by key, each with the types that share it. */
export const ratesKeys = (): ReadonlyArray<{
  key: string;
  types: ReadonlyArray<QuoteEngine<BaseInputs>>;
}> => {
  const out = new Map<string, Array<QuoteEngine<BaseInputs>>>();
  for (const e of quoteEngines()) out.set(e.ratesKey, [...(out.get(e.ratesKey) ?? []), e]);
  return [...out].map(([key, types]) => ({ key, types }));
};

export interface QuoteRun {
  readonly inputs: BaseInputs;
  readonly result: CalcResult;
  readonly description: QuoteDescription;
}

/**
 * Normalizes and prices a quote on `engine`. Never throws: an engine bug comes back as a warning
 * on an empty result, so a bad quote can still be opened and fixed. The screen and the server
 * both price with this, so what is saved and printed is what was on the screen.
 */
export const runEngine = (
  engine: QuoteEngine<BaseInputs>,
  rawInputs: unknown,
  ctx: QuotingContext,
): QuoteRun => {
  let inputs: BaseInputs;
  try {
    inputs = engine.normalize(rawInputs, ctx);
  } catch (e) {
    inputs = engine.defaults(ctx);
    return {
      inputs,
      result: emptyResult(`Could not read the quote's inputs: ${String(e)}`),
      description: { title: engine.title, dims: null, dimsAre: null, lines: [], boardLabel: null },
    };
  }
  let result: CalcResult;
  try {
    result = applyMinimumPerBreak(engine.calc(inputs, ctx), ctx.settings.minBreakValue);
  } catch (e) {
    result = emptyResult(`Could not price this quote: ${String(e)}`);
  }
  if (result.otherPrice) {
    result = withOtherPrice(result, soldOtherPrice(result.otherPrice, result.columns));
  }
  let description: QuoteDescription;
  try {
    description = engine.describe(inputs, ctx);
  } catch {
    description = { title: engine.title, dims: null, dimsAre: null, lines: [], boardLabel: null };
  }
  return { inputs, result, description };
};

/** `runEngine` on the engine of the quote's type. */
export const runQuote = (id: QuoteTypeId, rawInputs: unknown, ctx: QuotingContext): QuoteRun =>
  runEngine(quoteEngine(id), rawInputs, ctx);

/** The breaks of a quote that a larger quantity beats on total cost (`cheaper-more.ts`). */
export const cheaperForQuote = (
  id: QuoteTypeId,
  { inputs, result }: Pick<QuoteRun, "inputs" | "result">,
  ctx: QuotingContext,
): ReadonlyArray<CheaperQuantity> =>
  cheaperQuantities(
    inputs,
    result,
    (at) => runQuote(id, at, ctx).result,
    num(boxesRatesOf(ctx).smallSqft),
  );

/**
 * The job at the quote's second price (`CalcResult.otherPrice`), as sold and as made: its inputs,
 * its run, and what it adds to a piece's cost at each quantity. Null on a type with no second
 * price.
 */
export const otherWayRun = (
  id: QuoteTypeId,
  rawInputs: unknown,
  ctx: QuotingContext,
): { readonly run: QuoteRun; readonly addsToCost: (quantity: number) => number } | null => {
  const engine = quoteEngine(id);
  if (!engine.otherWay) return null;
  const own = runQuote(id, rawInputs, ctx);
  const run = runQuote(id, engine.otherWay(own.inputs), ctx);
  const costAt = (r: QuoteRun, quantity: number) =>
    r.result.columns.find((c) => c.qty === quantity)?.costPerPc ?? 0;
  return { run, addsToCost: (quantity) => costAt(run, quantity) - costAt(own, quantity) };
};
