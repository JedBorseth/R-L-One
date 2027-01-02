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

export const redactSpec = (user: StaffUser, spec: SpecDetail): SpecDetail => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  // What a price makes over its cost: reps see that, not the cost itself.
  const markups = costs || user.can("margins.view");
  const contacts = seesContacts(user);
  if (prices && costs && contacts) return spec;
  return new SpecDetail({
    ...spec,
    ...(!contacts && { contactName: null }),
    ...(!prices && {
      usdPrices: null,
      potentialValue: null,
      palletPrice: null,
      lastOrder: redactLastOrder(spec.lastOrder),
      ...redactPriceHistory(spec.priceHistory, spec.lastPriced),
      charges: spec.charges.map((c) => new SpecCharge({ ...c, price: null, amounts: [] })),
    }),
    aiConversion: redactAiConversion(spec.aiConversion, prices),
    qtyBreaks: spec.qtyBreaks.map(
      (b) =>
        new SpecQtyBreak({
          ...b,
          ...(!costs && { totalCostPer1000: null }),
          ...(!markups && { markupPct: null }),
          ...(!prices && { priceEach: null, beforeIncrease: null, minOrderValue: null }),
        }),
    ),
  });
};

export const redactSpecSummary = (user: StaffUser, spec: SpecSummary): SpecSummary =>
  user.can("prices.view") ? spec : new SpecSummary({ ...spec, potentialValue: null });

/**
 * Who asked and who replied are usually the customer's people, so staff without `contacts.view` get
 * neither, nor where it was sent, nor any phone number or email in the notes.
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
