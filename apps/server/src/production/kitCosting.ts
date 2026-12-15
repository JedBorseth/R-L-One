/**
 * Kit costing, kept simple on the owner's word (go-live questionnaire S6): a kit costs its
 * components plus its assembly labour. Pure functions shared by the spec's kit costing, the
 * component jobs raised with an order, and the kits booked into stock.
 */

/** A costed quantity break of a spec version. */
export interface CostedBreak {
  readonly quantity: number;
  readonly costPer1000: number;
}

/**
 * Cost per each at `quantity` from a version's costed breaks: the nearest break at or below
 * the quantity, else the lowest break above it. Null when no break is costed.
 */
export const costEachAt = (breaks: ReadonlyArray<CostedBreak>, quantity: number) => {
  const sorted = [...breaks].sort((a, b) => a.quantity - b.quantity);
  const below = sorted.filter((b) => b.quantity <= quantity).at(-1);
  const chosen = below ?? sorted[0];
  return chosen === undefined ? null : chosen.costPer1000 / 1000;
};

/** An assembly step as costed: a route operation and its work centre's labour rate. */
export interface LabourStep {
  readonly setupMinutes: number;
  /** Kits per hour, the whole crew. */
  readonly runSpeed: number;
  /** People on the crew. */
  readonly operators: number;
  /** Per person per hour. */
  readonly labourRate: number;
}

/**
 * Standard labour per kit for `quantity` kits: each step's set-up and run time (quantity ÷
 * kits per hour), times the crew, times the labour rate, spread over the quantity. Hand
 * assembly is not timed per operator (P10), so this is what a kit carries.
 */
export const labourEach = (steps: ReadonlyArray<LabourStep>, quantity: number) => {
  if (quantity <= 0) return 0;
  const total = steps.reduce((sum, step) => {
    const hours = step.setupMinutes / 60 + (step.runSpeed > 0 ? quantity / step.runSpeed : 0);
    return sum + hours * step.operators * step.labourRate;
  }, 0);
  return total / quantity;
};

/** A kit's bought-in part as costed: rl-erp's kit template terms. */
export interface BoughtInTerms {
  readonly unitCost: number;
  readonly qtyPerKit: number;
  /** The fewest the supplier sells; 0 for no minimum. */
  readonly moq: number;
  /** Overs bought on top of what the kits need, %. */
  readonly oversPct: number;
  /** One-time set-up per order. */
  readonly setupCost: number;
}

/**
 * What one kit carries for a bought-in part at `kits` kits (rl-erp
 * `legacy/js/templates/kit.js`): max(moq, ⌈need × (1 + overs)⌉) parts at the unit cost plus
 * the set-up, spread over the kits. So a small run pays more each for its minimum and set-up.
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

/** Rounds a cost per each to 4 decimals, as costs are stored. */
export const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/** Whole units of a component for `kits` kits (a part-used component is still one). */
export const componentsFor = (kits: number, qtyPerKit: number) =>
  Math.ceil(kits * qtyPerKit - 1e-9);
