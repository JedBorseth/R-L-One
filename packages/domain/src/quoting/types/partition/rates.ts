import { mergeRates, num } from "../../common.ts";
import type { QuotingContext } from "../../types.ts";

/**
 * Rates key "partition", shaped like rl-erp's `settings.quoting.partition` so its saved values
 * carry across. Every number here is a MADE-UP placeholder for the owner's rates.
 */

/** $/pc = (wages × (1 + benefits) + machine) ÷ pcs/hr. */
export interface PartitionMachine {
  readonly label: string;
  /** Wages $/hr, or the machine's total $/hr when `noBen`. */
  readonly wages: number;
  /** Machine $/hr (glue, dies, hydro). */
  readonly machine: number;
  readonly setupHrs: number;
  /** Set-up $/hr; null = wages (+ benefits). */
  readonly setupRate: number | null;
  /** Pieces (or sheets, or partitions, see `basis`) per hour. */
  readonly pcsHr: number;
  /** Double-wall speed; null = same as `pcsHr`. */
  readonly pcsHrDW?: number | null;
  /** A fixed $/pc instead of the formula; null = formula. */
  readonly perPc: number | null;
  readonly basis: "piece" | "sheet" | "partition";
  /** `wages` is the machine's total $/hr: no benefits added (die cutters). */
  readonly noBen?: boolean;
  /** RL One machine this row runs on, for a won quote's route. */
  readonly machineCode: string | null;
}

export const PARTITION_MACHINE_ORDER = [
  "sheeter",
  "guillotine",
  "slotter",
  "rotary",
  "flatbed",
  "handfed",
] as const;
export type PartitionMachineKey = (typeof PARTITION_MACHINE_ORDER)[number];

/** Pieces each way and manual assembly $. */
export interface PartitionCell {
  readonly name: string;
  readonly long: number;
  readonly short: number;
  /** Manual assembly $ per partition. */
  readonly manual: number;
  /** One piece (W × L) instead of long and short pieces. */
  readonly pad?: boolean;
}

export interface PartitionRates {
  readonly machines: Readonly<Record<PartitionMachineKey, PartitionMachine>>;
  /** On top of the sheet layout, %. */
  readonly wastePct: number;
  /** Extra stock sheets for spoilage, %. Custom sheets and sheets off the roll take none. */
  readonly stockSpoilagePct: number;
  /** Trim round the whole die on each side, inches. A quote can change it. */
  readonly dieTrim: number;
  /** Inches from the box wall to the extra piece. A quote can change it. */
  readonly airCell: number;
  /** Default corrugated stock sheet, inches. */
  readonly stock: { readonly w: number; readonly l: number };
  readonly rollWidths: ReadonlyArray<number>;
  readonly maxSheetL: number;
  /** Hand stripping $ per piece per difficulty level. */
  readonly stripPerPc: number;
  /** Manual assembly $/hr (labour hours and the route's speed). */
  readonly manualHourly: number;
  readonly productionCharge: number;
  /** Partitions in the "<5,000 sq ft" column. */
  readonly smallQty: number;
  readonly gpPct: number;
  /** mm → inches. */
  readonly metricFactor: number;
  /** 40pt chipboard $/MSF by total sq ft bracket (<5,000 · 5,000 · 10,000 · 25,000 · 50,000). */
  readonly chip: { readonly label: string; readonly prices: ReadonlyArray<number> };
  /** Only for ordering the rolls, bought by weight; quotes price by `chip`'s $/MSF. */
  readonly chipRoll: {
    readonly lbPerMSF: number;
    readonly perTon: number;
    readonly tonLbs: number;
  };
  readonly cells: ReadonlyArray<PartitionCell>;
  readonly columns: ReadonlyArray<number>;
  readonly qtyColumns: ReadonlyArray<number>;
  /**
   * Thickness for the cell size, inches; the boxes rates' `allow` wins for corrugated once saved.
   */
  readonly cal: Readonly<Record<string, number>>;
  /** The hand steps' machines on a won quote's route. */
  readonly manualMachineCode: string | null;
  readonly stripMachineCode: string | null;
  /** When a quote leaves it blank: a multiple of 5. */
  readonly bundleQty: number;
  /**
   * Board thicknesses a piece adds to a collapsed partition: 1 = the pieces lie flat on one
   * another.
   */
  readonly collapsedBoardsPerPiece: number;
}

/** What a quote starts on, and a cell count nobody knows is read as. */
export const PARTITION_DEFAULT_CELL: PartitionCell = {
  name: "12 cell - 3 x 4",
  long: 2,
  short: 3,
  manual: 0.1,
};

/** The assembly $ are placeholders. */
const CELLS: ReadonlyArray<PartitionCell> = [
  { name: "4 cell", long: 1, short: 1, manual: 0.05 },
  { name: "6 cell", long: 1, short: 2, manual: 0.05 },
  { name: "8 cell", long: 1, short: 3, manual: 0.05 },
  { name: "9 cell", long: 2, short: 2, manual: 0.1 },
  PARTITION_DEFAULT_CELL,
  { name: "15 cell - 3 x 5", long: 2, short: 4, manual: 0.1 },
  { name: "16 cell", long: 3, short: 3, manual: 0.15 },
  { name: "20 cell", long: 3, short: 4, manual: 0.15 },
  { name: "24 cell - 3 x 8", long: 2, short: 7, manual: 0.2 },
  { name: "24 cell - 4 x 6", long: 3, short: 5, manual: 0.2 },
  { name: "25 cell", long: 4, short: 4, manual: 0.2 },
  { name: "30 cell 5 x 6", long: 4, short: 5, manual: 0.25 },
  { name: "36 cell 6x6", long: 5, short: 5, manual: 0.25 },
  { name: "12 cell reverse", long: 6, short: 3, manual: 0.5 },
  { name: "40 cell 4x10", long: 3, short: 9, manual: 1 },
  { name: "PAD", long: 0.5, short: 0.5, manual: 0, pad: true },
];

export const PARTITION_CHIP_BRACKETS: ReadonlyArray<string> = [
  "<5,000",
  "5,000",
  "10,000",
  "25,000",
  "50,000",
];
export const PARTITION_CHIP_BREAKS: ReadonlyArray<number> = [5000, 10000, 25000, 50000];
export const partitionChipBracketIdx = (sqft: number) =>
  sqft < 5000 ? 0 : sqft < 10000 ? 1 : sqft < 25000 ? 2 : sqft < 50000 ? 3 : 4;

const machine = (
  basis: PartitionMachine["basis"],
  row: Pick<PartitionMachine, "label" | "wages" | "machine" | "setupHrs" | "pcsHr"> &
    Partial<PartitionMachine>,
): PartitionMachine => ({ setupRate: null, perPc: null, machineCode: null, basis, ...row });

const dieCutter = (
  label: string,
  wages: number,
  setupHrs: number,
  pcsHr: number,
  doubleWall: Pick<PartitionMachine, "pcsHrDW"> = {},
) => machine("sheet", { label, wages, machine: 0, noBen: true, setupHrs, pcsHr, ...doubleWall });

export const defaultPartitionRates = (): PartitionRates => ({
  machines: {
    slotter: machine("piece", {
      label: "Slotter",
      wages: 50,
      machine: 2,
      setupHrs: 0.5,
      pcsHr: 4000,
    }),
    guillotine: machine("piece", {
      label: "Guillotine",
      wages: 50,
      machine: 2,
      setupHrs: 0.25,
      setupRate: 60,
      pcsHr: 4000,
    }),
    sheeter: machine("sheet", {
      label: "Sheeter",
      wages: 60,
      machine: 2,
      setupHrs: 0.25,
      pcsHr: 800,
    }),
    rotary: dieCutter("Rotary die cutter", 120, 0.5, 1500, { pcsHrDW: 1500 }),
    flatbed: dieCutter("Flatbed die cutter", 60, 0.5, 500, { pcsHrDW: 400 }),
    // No rate until staff enter one: a quote on it is warned, not priced on a made-up figure.
    handfed: dieCutter("Handfed die cutter", 0, 0, 0),
  },
  wastePct: 10,
  stockSpoilagePct: 5,
  dieTrim: 0.5,
  airCell: 0.5,
  stock: { w: 48, l: 80 },
  rollWidths: [36, 42, 48],
  maxSheetL: 80,
  stripPerPc: 0.04,
  manualHourly: 30,
  productionCharge: 40,
  smallQty: 3000,
  gpPct: 40,
  metricFactor: 0.03937,
  chip: { label: "40pt chipboard", prices: [100, 90, 80, 75, 70] },
  // A ton is 2,000 lb (a unit, not a rate).
  chipRoll: { lbPerMSF: 100, perTon: 800, tonLbs: 2000 },
  cells: CELLS,
  columns: [5000, 10000, 25000, 50000],
  qtyColumns: [1000, 2500, 5000, 10000],
  cal: { chip: 0.0625, E: 0.0625, F: 0.03125, B: 0.125, C: 0.15625, EB: 0.1875, BC: 0.25 },
  manualMachineCode: null,
  stripMachineCode: null,
  // RL usually bundles 15.
  bundleQty: 15,
  collapsedBoardsPerPiece: 1,
});

/** An empty saved cell list keeps the defaults. */
export const partitionRates = (ctx: QuotingContext): PartitionRates => {
  const d = defaultPartitionRates();
  const R = mergeRates(d, ctx.savedRates("partition"));
  return {
    ...R,
    cells: R.cells.length > 0 ? R.cells : d.cells,
    rollWidths: R.rollWidths.map(num).filter((x) => x > 0),
  };
};
