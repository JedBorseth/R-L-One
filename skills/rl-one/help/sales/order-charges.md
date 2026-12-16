---
title: Charges on an order
summary: Add or correct the extra charges billed with an order (plates, dies, pallets, freight), once or with every despatch.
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
- The acknowledgement lists the one-time charges billed on the first invoice.

## Coming from OrderlineBOX

Replaces the order's extra charges on Sales Order (`PCKt014`). Quote charges are billed on the
order ([departures](../../../../docs/orderline-departures.md), "Quote charges are billed on the
order").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [A sales order](sales-order-record.md)
