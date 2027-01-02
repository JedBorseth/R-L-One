/** A kit costs its components plus its assembly labour (go-live questionnaire S6). */

export interface CostedBreak {
  readonly quantity: number;
  readonly costPer1000: number;
}

/** The nearest break at or below `quantity`, else the lowest above it. Null when none is costed. */
export const costEachAt = (breaks: ReadonlyArray<CostedBreak>, quantity: number) => {
  const sorted = [...breaks].sort((a, b) => a.quantity - b.quantity);
  const below = sorted.filter((b) => b.quantity <= quantity).at(-1);
  const chosen = below ?? sorted[0];
  return chosen === undefined ? null : chosen.costPer1000 / 1000;
};

export interface LabourStep {
  readonly setupMinutes: number;
  /** Kits per hour, the whole crew. */
  readonly runSpeed: number;
  readonly operators: number;
  /** Per person per hour. */
  readonly labourRate: number;
}

/**
 * Each step's set-up and run time, times the crew and the labour rate, spread over `quantity`. Hand
 * assembly is not timed (P10), so this is what a kit carries.
 */
export const labourEach = (steps: ReadonlyArray<LabourStep>, quantity: number) => {
  if (quantity <= 0) return 0;
  const total = steps.reduce((sum, step) => {
    const hours = step.setupMinutes / 60 + (step.runSpeed > 0 ? quantity / step.runSpeed : 0);
    return sum + hours * step.operators * step.labourRate;
  }, 0);
  return total / quantity;
};

/** rl-erp's kit template terms. */
export interface BoughtInTerms {
  readonly unitCost: number;
  readonly qtyPerKit: number;
  /** The fewest the supplier sells; 0 for none. */
  readonly moq: number;
  /** Overs bought on top of what the kits need, %. */
  readonly oversPct: number;
  /** Once per order. */
  readonly setupCost: number;
}

/**
 * As rl-erp's `legacy/js/templates/kit.js`: max(moq, ⌈need × (1 + overs)⌉) parts at the unit cost
 * plus the set-up, spread over the kits.
 */
export const boughtInEach = (terms: BoughtInTerms, kits: number) => {
  if (kits <= 0) return 0;
  const need = kits * terms.qtyPerKit;
  const bought = Math.max(
    Math.round(terms.moq),
    Math.ceil(need * (1 + terms.oversPct / 100) - 1e-9),
  );
  return (bought * terms.unitCost + terms.setupCost) / kits;
};

/** As costs are stored. */
export const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/** A part-used component is still one. */
export const componentsFor = (kits: number, qtyPerKit: number) =>
  Math.ceil(kits * qtyPerKit - 1e-9);
