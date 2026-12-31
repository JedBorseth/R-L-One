import {
  SpecCharge,
  SpecDetail,
  SpecQtyBreak,
  SpecSample,
  SpecSummary,
  type StaffUser,
} from "@rl-one/domain";
import { redactLastOrder } from "../sales/lastOrder.ts";
import { redactAiConversion } from "../shared/AiConversions.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { redactPriceHistory } from "./priceHistory.ts";

/**
 * A spec as `user` may see it: break prices (US$ ones too), the price per pallet, charge prices and quoted
 * price history blanked without `prices.view`, break costs without `costs.view`, markups without
 * that or `margins.view`, the contact's name without `contacts.view`.
 */
export const redactSpec = (user: StaffUser, spec: SpecDetail): SpecDetail => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  // What a price makes over its cost: reps see that, not the cost itself.
  const markups = costs || user.can("margins.view");
  const contacts = seesContacts(user);
  if (prices && costs && contacts) return spec;
  return new SpecDetail({
    ...spec,
    contactName: contacts ? spec.contactName : null,
    qtyBreaks: spec.qtyBreaks.map(
      (b) =>
        new SpecQtyBreak({
          ...b,
          totalCostPer1000: costs ? b.totalCostPer1000 : null,
          markupPct: markups ? b.markupPct : null,
          priceEach: prices ? b.priceEach : null,
          beforeIncrease: prices ? b.beforeIncrease : null,
          minOrderValue: prices ? b.minOrderValue : null,
        }),
    ),
    usdPrices: prices ? spec.usdPrices : null,
    // The estimated value of the spec's business a year is a selling value.
    potentialValue: prices ? spec.potentialValue : null,
    palletPrice: prices ? spec.palletPrice : null,
    aiConversion: redactAiConversion(spec.aiConversion, prices),
    lastOrder: prices ? spec.lastOrder : redactLastOrder(spec.lastOrder),
    ...(prices ? {} : redactPriceHistory(spec.priceHistory, spec.lastPriced)),
    charges: prices
      ? spec.charges
      : spec.charges.map((c) => new SpecCharge({ ...c, price: null, amounts: [] })),
  });
};

/** A spec list row: its potential value a year needs `prices.view`. */
export const redactSpecSummary = (user: StaffUser, spec: SpecSummary): SpecSummary =>
  user.can("prices.view") ? spec : new SpecSummary({ ...spec, potentialValue: null });

/**
 * A sample request as `user` may see it: who asked for it and who replied are usually the
 * customer's people, so staff without `contacts.view` get neither, nor where it was sent, nor
 * any phone number or email in the notes.
 */
export const redactSample = (user: StaffUser, sample: SpecSample): SpecSample =>
  seesContacts(user)
    ? sample
    : new SpecSample({
        ...sample,
        requestedBy: "",
        repliedBy: "",
        sentTo: "",
        notes: withoutContacts(sample.notes),
        replyNotes: withoutContacts(sample.replyNotes),
      });
