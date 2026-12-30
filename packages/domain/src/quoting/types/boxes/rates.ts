import type { QuotingSettingsValue } from "../../../Quote.ts";
import { benefitsTotal, mergeRates, num } from "../../common.ts";

/**
 * The boxes rate table (rates key "boxes"), shared by every box quote type. Field names and
 * nesting follow rl-erp's `settings.quoting.boxpad` (legacy/js/templates/boxpad.js `RATES`),
 * so the importer carries a saved rl-erp table across 1:1. Machine rows are rl-erp's
 * "B&P Hourly" rows, kept by `key`.
 *
 * Every number in `defaultBoxesRates()` is a made-up placeholder (round values) until the
 * owner's rates are entered on the Quoting rates screen. The flute allowance table is the
 * common sheet-plant chart rl-erp uses (not business data) and is ported as is.
 */

export interface BoxMachineRate {
  readonly key: string;
  readonly label: string;
  /** Wages $/hr for the crew. Benefits are added on top unless `noBen`. */
  readonly wages: number;
  /** The rate is the owner's total $/hr: no benefits added (die cutters). */
  readonly noBen: boolean;
  /** $/hr machine costs. */
  readonly glue: number;
  readonly dies: number;
  readonly hydro: number;
  readonly ink: number;
  readonly setupHrs: number;
  /** Pieces (or sheets, see `basis`) per hour. */
  readonly pcsPerHr: number;
  /** Speed on double wall, when different (die cutters). */
  readonly pcsPerHrDW: number | null;
  /** 'sheet' machines run sheets: $/piece = $/sheet ÷ number up. */
  readonly basis: "piece" | "sheet";
  /** Set-up multiplier on small runs. */
  readonly smallSetupX: number;
  /** RL One machine this row runs on, for the job route. */
  readonly machineCode: string | null;
}

export interface FluteAllowance {
  /** Inches added to the inside length, width and depth of a panel. */
  readonly l: number;
  readonly w: number;
  readonly d: number;
  /** Board caliper, for converting OD ↔ ID. */
  readonly cal: number;
}

export interface BoxExtraRate {
  readonly label: string;
  readonly setupMin: number;
  readonly perPc: number;
  /** Only cut on the Jumbo (handholes). */
  readonly jumboOnly: boolean;
}

export interface BoxesRates {
  readonly machines: ReadonlyArray<BoxMachineRate>;
  /** Small-run production handling, $ per order: light (SW under 32 ECT, or every SW) or heavy. */
  readonly smallRun: {
    readonly light: number;
    readonly heavy: number;
    readonly rule: "grade" | "wall";
  };
  /** A run under this many sq ft is a small run. */
  readonly smallSqft: number;
  /** Material waste multipliers. */
  readonly wasteNormal: number;
  readonly wasteSmall: number;
  /** Small-run $/MSF multiplier. */
  readonly smallPriceX: number;
  /** Jumbo printing adds this % of material to the selling price. */
  readonly printMaterialPct: number;
  /**
   * The gross profit % a new box quote, and a spec's costing, starts from (rl-erp keeps it as
   * `gp` in boxpad.js's quote defaults; the importer carries it here).
   */
  readonly gpPct: number;
  /** Trailer inside length, inches (pallets per truck). */
  readonly truckLengthIn: number;
  /** Trailer inside width, inches (RL One only). */
  readonly truckWidthIn: number;
  /** Loaded pallets stacked one on another in the trailer (RL One only). */
  readonly palletsHigh: number;
  /** The pallet, inches: width and length (RL One only). */
  readonly palletWidthIn: number;
  readonly palletLengthIn: number;
  /** Overhang allowed past each edge of the pallet, inches (RL One only). */
  readonly palletOverhangIn: number;
  /** Highest stack of pieces on a pallet, inches, not counting the pallet (RL One only). */
  readonly palletLoadHeightIn: number;
  /**
   * Pieces in a bundle when a quote leaves its bundle quantity blank (RL One only): a box that
   * ships knocked down, and flat work (pads, sheets, trays, wraps, die-cut blanks). 0 = not
   * bundled. The worked-out quantity per pallet rounds down to whole bundles.
   */
  readonly bundleQtyFolded: number;
  readonly bundleQtyFlat: number;
  /** Per-flute allowances: E, F, B, C, EB, BC, and any added on Quoting rates. */
  readonly allow: Readonly<Record<string, FluteAllowance>>;
  readonly printSetupMinPerColour: number;
  /** $ of ink per 1,000 sq ft printed, per colour, at 100% coverage. */
  readonly inkPerMSF: number;
  /**
   * $ for each custom ink (one not kept in bulk), spread over the run like other set-up (RL One
   * only). 0 until staff set it: no charge.
   */
  readonly customInkSetup: number;
  readonly extras: Readonly<Record<string, BoxExtraRate>>;
  /** Pads: count & band, $ per piece added to the price. */
  readonly bandPerPc: number;
  /** Die cut: gap between the pieces of a die, inches (0 = cut on a common line). */
  readonly dcGutter: number;
  /** Die cut: the trim a new quote's sheet starts with, inches, both sides together. */
  readonly dcTrim: number;
  /** Die cut quotes saved before they had a finished size and trim: left at each edge, inches. */
  readonly dcMargin: number;
  /** Die cut: hand stripping $ per piece per difficulty level (flatbed). */
  readonly stripPerPc: number;
  /** Pads and die cut: one-time $ for ordering a custom sheet (no trim), spread over the run. */
  readonly padCustomSetup: number;
  /** RL One machine for the hand-stripping step (RL One only; rl-erp used a work centre). */
  readonly stripMachineCode: string | null;
}

const machine = (
  key: string,
  label: string,
  v: Partial<Omit<BoxMachineRate, "key" | "label">>,
): BoxMachineRate => ({
  key,
  label,
  wages: 0,
  noBen: false,
  glue: 0,
  dies: 0,
  hydro: 0,
  ink: 0,
  setupHrs: 0,
  pcsPerHr: 0,
  pcsPerHrDW: null,
  basis: "piece",
  smallSetupX: 1.25,
  machineCode: null,
  ...v,
});

/** Placeholder rates (made-up round numbers). Row order is rl-erp's B&P Hourly order. */
export const defaultBoxesRates = (): BoxesRates => ({
  machines: [
    machine("gluing", "Gluing", { wages: 100, hydro: 2, setupHrs: 0.25, pcsPerHr: 600 }),
    machine("laminator", "Laminator", {
      wages: 200,
      glue: 40,
      dies: 2,
      hydro: 2,
      setupHrs: 0.5,
      pcsPerHr: 100,
    }),
    machine("slitter", "Slitter", { wages: 80, dies: 2, hydro: 2, setupHrs: 0.5, pcsPerHr: 400 }),
    machine("aopack", "AOpack", { wages: 100, hydro: 2, setupHrs: 0.25, pcsPerHr: 400 }),
    machine("jumbo", "Jumbo plain", { wages: 150, hydro: 2, setupHrs: 0.5, pcsPerHr: 600 }),
    machine("jumboprint", "Jumbo printing", {
      wages: 150,
      hydro: 3,
      ink: 40,
      setupHrs: 1,
      pcsPerHr: 600,
    }),
    machine("guillotine", "Guillotine", { wages: 75, hydro: 2, setupHrs: 0.25, pcsPerHr: 4000 }),
    machine("sheeter", "Sheeter", { wages: 80, hydro: 2, setupHrs: 0.25, pcsPerHr: 1200 }),
    machine("rotary", "Rotary die cutter", {
      wages: 140,
      noBen: true,
      setupHrs: 0.5,
      pcsPerHr: 2500,
      pcsPerHrDW: 2000,
      basis: "sheet",
      smallSetupX: 1,
    }),
    machine("flatbed", "Flatbed die cutter", {
      wages: 75,
      noBen: true,
      setupHrs: 0.5,
      pcsPerHr: 500,
      pcsPerHrDW: 400,
      basis: "sheet",
      smallSetupX: 1,
    }),
    // No rate until staff enter one: a quote on it is warned, not priced on a made-up figure.
    machine("handfed", "Handfed die cutter", { noBen: true, basis: "sheet", smallSetupX: 1 }),
    machine("stapling", "Stapling", { wages: 30, hydro: 1, setupHrs: 0.1, pcsPerHr: 250 }),
    machine("tbd", "TBD", { pcsPerHr: 1 }),
  ],
  smallRun: { light: 25, heavy: 40, rule: "grade" },
  smallSqft: 5000,
  wasteNormal: 1.05,
  wasteSmall: 1.2,
  smallPriceX: 1.2,
  printMaterialPct: 5,
  // Made-up placeholder: `pnpm import:rl-erp` brings in rl-erp's starting gross profit.
  gpPct: 30,
  truckLengthIn: 636,
  // Pallets and trucks (docs/quoting.md): placeholders for the plant to confirm.
  truckWidthIn: 98,
  palletsHigh: 1,
  palletWidthIn: 40,
  palletLengthIn: 48,
  palletOverhangIn: 2,
  palletLoadHeightIn: 48,
  // Trello card 44: boxes are bundled in 15s or 25s, so the estimator picks; flat work is 25s.
  bundleQtyFolded: 0,
  bundleQtyFlat: 25,
  // rl-erp round 9: the common sheet-plant allowance chart (inches per panel), caliper for OD ↔ ID.
  allow: {
    E: { l: 0.0625, w: 0.0625, d: 0.125, cal: 0.0625 },
    F: { l: 0.03125, w: 0.03125, d: 0.0625, cal: 0.03125 },
    B: { l: 0.125, w: 0.125, d: 0.25, cal: 0.125 },
    C: { l: 0.1875, w: 0.1875, d: 0.375, cal: 0.15625 },
    EB: { l: 0.1875, w: 0.1875, d: 0.375, cal: 0.1875 },
    BC: { l: 0.25, w: 0.25, d: 0.5, cal: 0.25 },
  },
  printSetupMinPerColour: 10,
  inkPerMSF: 10,
  // Not a placeholder: nothing is charged until staff enter a figure.
  customInkSetup: 0,
  extras: { handholes: { label: "Handholes", setupMin: 10, perPc: 0.05, jumboOnly: true } },
  bandPerPc: 0.02,
  dcGutter: 0,
  dcTrim: 1,
  dcMargin: 0,
  stripPerPc: 0.04,
  padCustomSetup: 100,
  stripMachineCode: null,
});

/**
 * The saved table merged over the defaults. As rl-erp does: perforation and extra-score
 * extras are dropped (round 10) and handholes are always Jumbo-only.
 */
/** The quoting rates key the box engines share. */
export const BOXES_RATES_KEY = "boxes";

export const boxesRates = (saved: unknown): BoxesRates => {
  const r = mergeRates(defaultBoxesRates(), saved);
  const extras: Record<string, BoxExtraRate> = {};
  for (const [k, x] of Object.entries(r.extras ?? {})) {
    if (k === "perf" || k === "scores") continue;
    extras[k] = k === "handholes" ? { ...x, jumboOnly: true } : x;
  }
  return { ...r, extras };
};

/** A machine row with its costs worked out (rl-erp `machineCalc`). */
export interface MachineCost extends BoxMachineRate {
  /** Wages incl. benefits (or the total rate when `noBen`), $/hr. */
  readonly totalWages: number;
  readonly machineCost: number;
  /** Total $/hr. */
  readonly hourly: number;
  /** $ per piece (or per sheet for 'sheet' machines). */
  readonly perPc: number;
  /** Set-up charge, $. */
  readonly setup: number;
  readonly setupSmall: number;
}

export const machineCalc = (m: BoxMachineRate, settings: QuotingSettingsValue): MachineCost => {
  const ben = benefitsTotal(settings);
  const totalWages = num(m.wages) * (1 + (m.noBen ? 0 : ben));
  const machineCost = num(m.glue) + num(m.dies) + num(m.hydro) + num(m.ink);
  const hourly = totalWages + machineCost;
  const setup = num(m.setupHrs) * totalWages;
  return {
    ...m,
    totalWages,
    machineCost,
    hourly,
    perPc: num(m.pcsPerHr) > 0 ? hourly / num(m.pcsPerHr) : 0,
    setup,
    setupSmall: setup * (num(m.smallSetupX) || 1),
  };
};
