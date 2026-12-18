---
title: Charges on an order
summary: Add or correct the extra charges billed with an order (plates, dies, freight), once or with every despatch, and see what its pallets will cost.
screens: ["/orders/$orderNo", "/orders/new"]
roles: [sales, manager, admin]
---

# Charges on an order

Charges are amounts billed beside the goods: print plates, cutting dies, pallets, freight. A
**once** charge goes on the order's next invoice; an **every despatch** charge on each one.

## Where

- While entering an order: the **Charges** panel under the lines.
- On a saved order: Sales → Sales orders → the order → **Charges** panel → **Edit charges**.

Needs `orders.edit` and `prices.view` (Sales / CSR, Manager, Admin).

## Pallets

When the line's item has a price per pallet, the panel shows **Pallets, line 1 (estimate)**: the
whole pallets the line's quantity takes × the price. It is an estimate. Each despatch's invoice
bills the pallets that really shipped, as its own **Pallets** line, so don't add a pallet charge
by hand as well: it would bill twice. With no quantity per pallet on the item, only the price shows.

The line keeps the price it was entered with. To change it, click the line, choose **Edit PO,
reference or description…** and type **Price per pallet** (needs `orders.edit` and
`prices.edit`: Manager, Admin). 0 is free; blank is no pallet
charge.

## Steps

1. Press **Edit charges** (or **Add charge** while entering an order).
2. For each charge, type a description ("e.g. Print plates") and its value.
3. Tick **Every despatch** for a charge billed with each shipment; leave it unticked to bill it
   once, with the next despatch.
4. **Add charge** for another; the bin button removes one.
5. Press **Save charges**.

## Good to know

- An item's **first order** fills in the one-time charges from its quote (plates, dies,
  tooling). A charge priced per quantity break is offered at the amount for the line's quantity,
  and follows the quantity until you type over it; one that charges nothing at that quantity is
  left off.
- Charges already invoiced are listed as "Already invoiced" and can't be changed here: correct
  them with a credit note ([Invoices](../despatch-finance/invoices.md)).
- Each charge on the panel shows **Once** or **Every despatch**, and **Invoiced** once billed.
- Charges are billed on the order's despatch invoices, so they need a line still open that is
  not **Make only**. Once nothing is left to despatch, a new or changed charge would never be
  invoiced and is refused: put it on a [manual invoice](../despatch-finance/raise-a-manual-invoice.md)
  instead. Charges still waiting can only be removed then.
- If the charges change while you have **Edit charges** open (a despatch invoices one, or
  someone else edits them), saving is refused: close the dialog, open it again and check.
- The acknowledgement lists the one-time charges billed on the first invoice.

## Coming from OrderlineBOX

Replaces the order's extra charges on Sales Order (`PCKt014`). Quote charges are billed on the
order ([departures](../../../../docs/orderline-departures.md), "Quote charges are billed on the
order").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [A sales order](sales-order-record.md)
