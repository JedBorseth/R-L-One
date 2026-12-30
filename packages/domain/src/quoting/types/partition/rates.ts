import { mergeRates, num } from "../../common.ts";
import type { QuotingContext } from "../../types.ts";

/**
 * The partitions rate table (rates key "partition"), shaped like rl-erp's
 * `settings.quoting.partition` (legacy/js/templates/partition.js `DEF`) so its saved values
 * carry across 1:1. rl-erp's `workcenterId` becomes `machineCode` (an RL One machine).
 *
 * Every number here is a MADE-UP placeholder: the owner's rates are loaded by the importer or
 * typed on the Quoting rates screen.
 */

/** A machine row (rl-erp PART Hourly). $/pc = (wages × (1 + benefits) + machine) ÷ pcs/hr. */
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

export type PartitionMachineKey =
  | "sheeter"
  | "guillotine"
  | "slotter"
  | "rotary"
  | "flatbed"
  | "handfed";

/** A cell count (rl-erp PART TABLES A73:G88): pieces each way and manual assembly $. */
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
  /** Waste on top of the sheet layout, %: rl-erp's spoilage allowance, priced on the sheets. */
  readonly wastePct: number;
  /**
   * Extra stock sheets taken for spoilage, % (Trello card 121, Mike: "stock sheets: allow 5%
   * extra"). Sheets ordered to a custom size, or cut off the roll, take none: the order quantity
   * ÷ the number up. RL One only, so the importer keeps the stored value.
   */
  readonly stockSpoilagePct: number;
  /**
   * Die cut: trim around the whole die on each side, inches (card 121: 0.5", so the sheet is 1"
   * bigger than the die each way). A quote can change it. RL One only.
   */
  readonly dieTrim: number;
  /** Air cells: inches from the box wall to the extra piece. A quote can change it. RL One only. */
  readonly airCell: number;
  /** Default corrugated stock sheet, inches. */
  readonly stock: { readonly w: number; readonly l: number };
  /** Chipboard roll stock widths, inches. */
  readonly rollWidths: ReadonlyArray<number>;
  /** Longest sheet the roll is sheeted to, inches. */
  readonly maxSheetL: number;
  /** Hand stripping $ per piece per difficulty level. */
  readonly stripPerPc: number;
  /** Manual assembly $/hr (labour hours and the route's speed). */
  readonly manualHourly: number;
  /** Production charge per run, $. */
  readonly productionCharge: number;
  /** Partitions in the "<5,000 sq ft" column. */
  readonly smallQty: number;
  /** Default gross profit, %. */
  readonly gpPct: number;
  /** mm → inches. */
  readonly metricFactor: number;
  /** 40pt chipboard $/MSF by total sq ft bracket (<5,000 · 5,000 · 10,000 · 25,000 · 50,000). */
  readonly chip: { readonly label: string; readonly prices: ReadonlyArray<number> };
  /**
   * Chipboard is bought off the roll by weight, per ton (rl-erp round 22): pounds per MSF, $ per
   * ton and pounds in a ton. Only for ordering the rolls; quotes price by `chip`'s $/MSF.
   */
  readonly chipRoll: {
    readonly lbPerMSF: number;
    readonly perTon: number;
    readonly tonLbs: number;
  };
  readonly cells: ReadonlyArray<PartitionCell>;
  /** Default sq ft brackets and quantities. */
  readonly columns: ReadonlyArray<number>;
  readonly qtyColumns: ReadonlyArray<number>;
  /**
   * Thickness for the cell size, inches: 40pt = 1/16" (owner), corrugated = the boxes' flute
   * calipers (read from the boxes rate table's `allow` when it has one).
   */
  readonly cal: Readonly<Record<string, number>>;
  /** RL One machines for the hand steps (rl-erp wc_assembly / wc_stripping). */
  readonly manualMachineCode: string | null;
  readonly stripMachineCode: string | null;
  /**
   * Partitions in a bundle when a quote leaves it blank: a multiple of 5 (Trello card 56, RL
   * One only). The pallet, stack height and truck are the box quotes' (boxes rates).
   */
  readonly bundleQty: number;
  /**
   * Board thicknesses a piece adds to a collapsed assembled partition (RL One only): it is
   * (long + short pieces) × this × the board caliper thick. 1 = the pieces lie flat on one another.
   */
  readonly collapsedBoardsPerPiece: number;
}

/** rl-erp CELLS: names and piece counts are the table's; the assembly $ are placeholders. */
const CELLS: ReadonlyArray<PartitionCell> = [
  { name: "4 cell", long: 1, short: 1, manual: 0.05 },
  { name: "6 cell", long: 1, short: 2, manual: 0.05 },
  { name: "8 cell", long: 1, short: 3, manual: 0.05 },
  { name: "9 cell", long: 2, short: 2, manual: 0.1 },
  { name: "12 cell - 3 x 4", long: 2, short: 3, manual: 0.1 },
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

/** Index of rl-erp's default cell type fallback (cells[4], "12 cell - 3 x 4"). */
export const PARTITION_DEFAULT_CELL_INDEX = 4;

export const PARTITION_MACHINE_ORDER: ReadonlyArray<PartitionMachineKey> = [
  "sheeter",
  "guillotine",
  "slotter",
  "rotary",
  "flatbed",
  "handfed",
];

/** Sq ft brackets of the chipboard row. */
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

export const defaultPartitionRates = (): PartitionRates => ({
  machines: {
    slotter: {
      label: "Slotter",
      wages: 50,
      machine: 2,
      setupHrs: 0.5,
      setupRate: null,
      pcsHr: 4000,
      perPc: null,
      basis: "piece",
      machineCode: null,
    },
    guillotine: {
      label: "Guillotine",
      wages: 50,
      machine: 2,
      setupHrs: 0.25,
      setupRate: 60,
      pcsHr: 4000,
      perPc: null,
      basis: "piece",
      machineCode: null,
    },
    sheeter: {
      label: "Sheeter",
      wages: 60,
      machine: 2,
      setupHrs: 0.25,
      setupRate: null,
      pcsHr: 800,
      perPc: null,
      basis: "sheet",
      machineCode: null,
    },
    rotary: {
      label: "Rotary die cutter",
      wages: 120,
      machine: 0,
      noBen: true,
      setupHrs: 0.5,
      setupRate: null,
      pcsHr: 1500,
      pcsHrDW: 1500,
      perPc: null,
      basis: "sheet",
      machineCode: null,
    },
    flatbed: {
      label: "Flatbed die cutter",
      wages: 60,
      machine: 0,
      noBen: true,
      setupHrs: 0.5,
      setupRate: null,
      pcsHr: 500,
      pcsHrDW: 400,
      perPc: null,
      basis: "sheet",
      machineCode: null,
    },
    // No rate until staff enter one: a quote on it is warned, not priced on a made-up figure.
    handfed: {
      label: "Handfed die cutter",
      wages: 0,
      machine: 0,
      noBen: true,
      setupHrs: 0,
      setupRate: null,
      pcsHr: 0,
      perPc: null,
      basis: "sheet",
      machineCode: null,
    },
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
  // A ton is 2,000 lb (a unit, not a rate); the weight and price are placeholders.
  chipRoll: { lbPerMSF: 100, perTon: 800, tonLbs: 2000 },
  cells: CELLS,
  columns: [5000, 10000, 25000, 50000],
  qtyColumns: [1000, 2500, 5000, 10000],
  cal: { chip: 0.0625, E: 0.0625, F: 0.03125, B: 0.125, C: 0.15625, EB: 0.1875, BC: 0.25 },
  manualMachineCode: null,
  stripMachineCode: null,
  // Trello card 56: bundles of 5, 10, 15, 20 or 25; RL usually bundles 15.
  bundleQty: 15,
  collapsedBoardsPerPiece: 1,
});

/** The saved table merged over the defaults (rl-erp `rates()`: an empty cell list keeps the defaults). */
export const partitionRates = (ctx: QuotingContext): PartitionRates => {
  const d = defaultPartitionRates();
  const R = mergeRates(d, ctx.savedRates("partition"));
  const cells = Array.isArray(R.cells) && R.cells.length > 0 ? R.cells : d.cells;
  const rollWidths = (Array.isArray(R.rollWidths) ? R.rollWidths : d.rollWidths)
    .map(num)
    .filter((x) => x > 0);
  return { ...R, cells, rollWidths };
};
