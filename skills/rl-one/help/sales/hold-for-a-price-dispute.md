---
title: Hold an order or invoice for a price dispute
summary: Stop an invoice from being issued while a customer disputes the price, on the order or on the invoice, and clear the hold once it is settled.
screens: ["/orders/$orderNo", "/invoices/$invoiceNo"]
roles: [sales, accounts, manager, admin]
---

# Hold an order or invoice for a price dispute

The customer says the price is wrong. Put the order or its invoice on hold, so the invoice can't
go out until the price is settled. Jobs and shipping carry on.

## Where

- **An order**: Sales → Sales orders → the order → **More order actions** (the three dots) → **Hold
  for a price dispute…**. Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin). It holds
  every invoice for the order, also ones raised later.
- **An invoice**: the invoice (page or side sheet) → **Price hold**. Only while it is **To issue**.
  Needs `invoicing.edit` (Order desk, Accounts, Manager, Admin). It holds that invoice alone.

## Steps

1. **What is in dispute?**: say what the customer expected, and on which line.
2. Press **Put on hold**. A notice on the record says why, who held it and when.
3. Settle the price with the customer, and correct it where it is wrong: on the order line
   ([Amend an order line](amend-an-order-line.md)) for what has yet to ship, and on the invoice
   ([Correct a pending invoice](../despatch-finance/correct-a-pending-invoice.md)) for what has.
4. Press **Clear hold** on the notice. The invoice can then be
   [issued](../despatch-finance/issue-and-post-invoices.md).

## Finding what is on hold

- Orders: [Sales orders](sales-orders.md) → **All orders** → filter **Price check** by **On price
  hold**.
- Invoices: [Invoices](../despatch-finance/invoices.md) → **To issue**: held ones show **Price
  hold**.

## Good to know

- An invoice held through its order names the order: clear the hold there.
- An invoice already issued can't be held. Correct it with an
  [amendment](../despatch-finance/amend-an-issued-invoice.md) or a
  [credit note](../despatch-finance/raise-a-credit-note.md). A credit note is never held.
- Changing the price doesn't clear the hold, and clearing it doesn't change the price.

## Coming from the old system

The old system had no hold for this.

## Related

- [How an order line is priced](how-a-line-is-priced.md)
- [Which correction?](../despatch-finance/which-correction.md)
