import { SpecCharge, SpecDetail, SpecQtyBreak, SpecSummary, type StaffUser } from "@rl-one/domain";

/**
 * A spec as `user` may see it: break prices and charge prices blanked without
 * `prices.view`, break costs and markups without `costs.view`.
 */
export const redactSpec = (user: StaffUser, spec: SpecDetail): SpecDetail => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return spec;
  return new SpecDetail({
    ...spec,
    qtyBreaks: spec.qtyBreaks.map(
      (b) =>
        new SpecQtyBreak({
          ...b,
          totalCostPer1000: costs ? b.totalCostPer1000 : null,
          markupPct: costs ? b.markupPct : null,
          priceEach: prices ? b.priceEach : null,
          minOrderValue: prices ? b.minOrderValue : null,
        }),
    ),
    // The estimated value of the spec's business a year is a selling value.
    potentialValue: prices ? spec.potentialValue : null,
    charges: prices ? spec.charges : spec.charges.map((c) => new SpecCharge({ ...c, price: null })),
  });
};

/** A spec list row: its potential value a year needs `prices.view`. */
export const redactSpecSummary = (user: StaffUser, spec: SpecSummary): SpecSummary =>
  user.can("prices.view") ? spec : new SpecSummary({ ...spec, potentialValue: null });
