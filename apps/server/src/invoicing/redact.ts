import type {
  InvoiceableOrder,
  InvoiceDetail,
  InvoiceSend,
  InvoiceSummary,
  ManualInvoiceLineDefaults,
  OrderDeposits,
  StaffUser,
} from "@rl-one/domain";
import { redactHold } from "../sales/redact.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";

const withoutAddressee = (send: InvoiceSend): InvoiceSend => ({
  ...send,
  sentTo: withoutContacts(send.sentTo),
});

/**
 * Invoices as `user` may see them: every amount on one is a selling value, line costs need
 * `costs.view`, and who it was sent to and what was wrong at the door may name a phone or email.
 */
export const redactInvoiceSummary = <I extends InvoiceSummary>(user: StaffUser, invoice: I): I => ({
  ...invoice,
  priceHold: redactHold(user, invoice.priceHold),
  ...(!user.can("prices.view") && {
    goodsTotal: null,
    taxTotal: null,
    total: null,
    chargesTotal: null,
  }),
  ...(!seesContacts(user) && {
    lastSent: invoice.lastSent && withoutAddressee(invoice.lastSent),
    deliveryProblem: invoice.deliveryProblem && {
      ...invoice.deliveryProblem,
      note: withoutContacts(invoice.deliveryProblem.note),
    },
  }),
});

export const redactInvoice = (user: StaffUser, row: InvoiceDetail): InvoiceDetail => {
  const summary = redactInvoiceSummary(user, row);
  const invoice = seesContacts(user)
    ? summary
    : { ...summary, sends: summary.sends.map(withoutAddressee) };
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return invoice;
  return {
    ...invoice,
    lines: invoice.lines.map((l) => ({
      ...l,
      ...(!costs && { costPrice: null }),
      ...(!prices && {
        price: null,
        goodsValue: null,
        taxValue: null,
        taxParts: l.taxParts.map((part) => ({ ...part, taxValue: null })),
      }),
    })),
    ...(!prices && {
      taxes: invoice.taxes.map((t) => ({ ...t, goodsValue: null, taxValue: null })),
      deposit: invoice.deposit && { ...invoice.deposit, used: null, usedTax: null, left: null },
    }),
    creditNotes: invoice.creditNotes.map((n) => redactInvoiceSummary(user, n)),
  };
};

/** A manual invoice line's starting price needs `prices.view`, its cost `costs.view`. */
export const redactLineDefaults = (
  user: StaffUser,
  defaults: ManualInvoiceLineDefaults,
): ManualInvoiceLineDefaults => ({
  ...defaults,
  ...(user.can("prices.view") ? {} : { price: null, priceSource: null }),
  ...(user.can("costs.view") ? {} : { costPrice: null }),
});

/** An order's values to invoice need `prices.view`, its lines' costs `costs.view`. */
export const redactInvoiceableOrder = (
  user: StaffUser,
  order: InvoiceableOrder,
): InvoiceableOrder => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  return {
    ...order,
    ...(!prices && {
      outstandingValue: null,
      charges: order.charges.map((c) => ({ ...c, value: null })),
    }),
    lines: order.lines.map((l) => ({
      ...l,
      ...(!prices && { price: null }),
      ...(!costs && { costPrice: null }),
    })),
  };
};

export const redactDeposits = (user: StaffUser, found: OrderDeposits): OrderDeposits =>
  user.can("prices.view")
    ? found
    : {
        orderValue: null,
        mostDeposit: null,
        deposits: found.deposits.map((d) => ({
          ...d,
          amount: null,
          used: null,
          credited: null,
          left: null,
          leftTax: null,
        })),
      };
