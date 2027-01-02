import type { QuotingSettingsValue } from "../../../Quote.ts";
import { benefitsTotal, mergeRates, num } from "../../common.ts";

/**
 * The boxes rate table, shared by every box quote type. Names and nesting follow rl-erp's
 * `settings.quoting.boxpad`, so the importer carries a saved table across 1:1. Every number in
 * `defaultBoxesRates()` is a made-up placeholder until the owner's rates are entered, but the flute
 * allowances, which are the common sheet-plant chart.
 */

export interface BoxMachineRate {
  readonly key: string;
  readonly label: string;
  /** $/hr for the crew. Benefits are added on top unless `noBen`. */
  readonly wages: number;
  /** The rate is the owner's total $/hr (die cutters). */
  readonly noBen: boolean;
  /** $/hr. */
  readonly glue: number;
  readonly dies: number;
  readonly hydro: number;
  readonly ink: number;
  readonly setupHrs: number;
  /** Or sheets, see `basis`. */
  readonly pcsPerHr: number;
  /** When different. */
  readonly pcsPerHrDW: number | null;
  /** 'sheet': $/piece = $/sheet ÷ number up. */
  readonly basis: "piece" | "sheet";
  /** On small runs. */
  readonly smallSetupX: number;
  /** For the job route. */
  readonly machineCode: string | null;
}

export interface FluteAllowance {
  /** Inches added to the inside size of a panel. */
  readonly l: number;
  readonly w: number;
  readonly d: number;
  /** Board caliper, for OD ↔ ID. */
  readonly cal: number;
}

export interface BoxExtraRate {
  readonly label: string;
  readonly setupMin: number;
  readonly perPc: number;
  readonly jumboOnly: boolean;
}

export interface BoxesRates {
  readonly machines: ReadonlyArray<BoxMachineRate>;
  /** $ per order: light is SW under 32 ECT, or every SW by the "wall" rule. */
  readonly smallRun: {
    readonly light: number;
    readonly heavy: number;
    readonly rule: "grade" | "wall";
  };
  /** Under this is a small run. */
  readonly smallSqft: number;
  /** Multipliers. */
  readonly wasteNormal: number;
  readonly wasteSmall: number;
  readonly smallPriceX: number;
  /** Of material, added to the selling price. */
  readonly printMaterialPct: number;
  /** What a new box quote, and a spec's costing, starts from. */
  readonly gpPct: number;
  /** Inside, inches. */
  readonly truckLengthIn: number;
  readonly truckWidthIn: number;
  readonly palletsHigh: number;
  /** Inches. */
  readonly palletWidthIn: number;
  readonly palletLengthIn: number;
  /** Past each edge, inches. */
  readonly palletOverhangIn: number;
  /** Inches, not counting the pallet. */
  readonly palletLoadHeightIn: number;
  /**
   * For a quote that leaves its bundle quantity blank: a box that ships knocked down, and flat
   * work. 0 = not bundled.
   */
  readonly bundleQtyFolded: number;
  readonly bundleQtyFlat: number;
  readonly allow: Readonly<Record<string, FluteAllowance>>;
  readonly printSetupMinPerColour: number;
  /** $ per 1,000 sq ft printed, per colour, at 100% coverage. */
  readonly inkPerMSF: number;
  /** $ for each ink not kept in bulk, spread over the run like other set-up. */
  readonly customInkSetup: number;
  readonly extras: Readonly<Record<string, BoxExtraRate>>;
  /** Count & band pads, $ added to the price. */
  readonly bandPerPc: number;
  /** Inches (0 = cut on a common line). */
  readonly dcGutter: number;
  /** A new quote's, inches, both sides together. */
  readonly dcTrim: number;
  /** Quotes saved before they had a finished size and trim: left at each edge, inches. */
  readonly dcMargin: number;
  /** Hand stripping, $ per difficulty level (flatbed). */
  readonly stripPerPc: number;
  /** $ for ordering a custom sheet (no trim), spread over the run. */
  readonly padCustomSetup: number;
  /** Hand stripping. */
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

/** Made-up round numbers, in rl-erp's B&P Hourly order. */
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
  // Made up: `pnpm import:rl-erp` brings in rl-erp's.
  gpPct: 30,
  truckLengthIn: 636,
  // Placeholders for the plant to confirm.
  truckWidthIn: 98,
  palletsHigh: 1,
  palletWidthIn: 40,
  palletLengthIn: 48,
  palletOverhangIn: 2,
  palletLoadHeightIn: 48,
  // Boxes are bundled in 15s or 25s, so the estimator picks; flat work is 25s.
  bundleQtyFolded: 0,
  bundleQtyFlat: 25,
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

export const BOXES_RATES_KEY = "boxes";

/**
 * As rl-erp does, perforation and extra-score extras are dropped and handholes are always
 * Jumbo-only.
 */
export const boxesRates = (saved: unknown): BoxesRates => {
  const r = mergeRates(defaultBoxesRates(), saved);
  const extras: Record<string, BoxExtraRate> = {};
  for (const [k, x] of Object.entries(r.extras ?? {})) {
    if (k === "perf" || k === "scores") continue;
    extras[k] = k === "handholes" ? { ...x, jumboOnly: true } : x;
  }
  return { ...r, extras };
};

export interface MachineCost extends BoxMachineRate {
  /** $/hr, incl. benefits. */
  readonly totalWages: number;
  readonly machineCost: number;
  /** $/hr. */
  readonly hourly: number;
  /** Per sheet for 'sheet' machines. */
  readonly perPc: number;
  /** $. */
  readonly setup: number;
  readonly setupSmall: number;
}

export const machineCalc = (m: BoxMachineRate, settings: QuotingSettingsValue): MachineCost => {
  const totalWages = num(m.wages) * (1 + (m.noBen ? 0 : benefitsTotal(settings)));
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
