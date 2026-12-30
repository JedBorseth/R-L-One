import type {
  InvoiceableOrder,
  InvoiceDetail,
  InvoiceSummary,
  ManualInvoiceLineDefaults,
  StaffUser,
} from "@rl-one/domain";
import { redactHold } from "../sales/redact.ts";

/**
 * Invoices as `user` may see them. Every amount on an invoice is a selling value, so staff
 * without `prices.view` get the totals, prices, goods and tax blanked; line costs need
 * `costs.view`.
 */
export const redactInvoiceSummary = (user: StaffUser, invoice: InvoiceSummary): InvoiceSummary =>
  user.can("prices.view")
    ? invoice
    : {
        ...invoice,
        goodsTotal: null,
        taxTotal: null,
        total: null,
        chargesTotal: null,
        priceHold: redactHold(user, invoice.priceHold),
      };

export const redactInvoice = (user: StaffUser, invoice: InvoiceDetail): InvoiceDetail => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  if (prices && costs) return invoice;
  return {
    ...invoice,
    ...(prices ? {} : { goodsTotal: null, taxTotal: null, total: null, chargesTotal: null }),
    priceHold: redactHold(user, invoice.priceHold),
    lines: invoice.lines.map((l) => ({
      ...l,
      price: prices ? l.price : null,
      goodsValue: prices ? l.goodsValue : null,
      taxValue: prices ? l.taxValue : null,
      costPrice: costs ? l.costPrice : null,
    })),
    taxes: prices
      ? invoice.taxes
      : invoice.taxes.map((t) => ({ ...t, goodsValue: null, taxValue: null })),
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
  if (prices && costs) return order;
  return {
    ...order,
    outstandingValue: prices ? order.outstandingValue : null,
    lines: order.lines.map((l) => ({
      ...l,
      price: prices ? l.price : null,
      costPrice: costs ? l.costPrice : null,
    })),
    charges: order.charges.map((c) => ({ ...c, value: prices ? c.value : null })),
  };
};
