---
title: Charges on an order
summary: Add or correct the extra charges billed with an order (plates, dies, freight), once or with every shipment, and see what its pallets will cost.
screens: ["/orders/$orderNo", "/orders/new"]
roles: [sales, manager, admin]
---

# Charges on an order

Charges are amounts billed beside the goods: print plates, cutting dies, pallets, freight. A
**once** charge goes on the order's next invoice; an **every shipment** charge on each one.

## Where

- While entering an order: the **Charges** panel under the lines.
- On a saved order: Sales → Sales orders → the order → **Charges** panel → **Edit charges**.

Needs `orders.edit` and `prices.view` (Sales / CSR, Order desk, Manager, Admin).

## Pallets

When the line's item has a price per pallet, the panel shows **Pallets, line 1 (estimate)**: the
whole pallets the line's quantity takes × the price. It is an estimate. Each shipment's invoice
bills the pallets that really shipped, as its own **Pallets** line, so don't add a pallet charge
by hand as well: it would bill twice. With no quantity per pallet on the item, only the price shows.

The line keeps the price it was entered with. To change it, press **Edit pallet price** on the
panel, type the new price for each line and press **Save**. No need to cancel the order or change
the item: it is for this order only, and the item keeps its own price. It is in the order's
currency, so on a US dollar order type US dollars: nothing you type is converted. 0 is free;
blank is no pallet charge. Shipments already invoiced keep the price they had. If the
acknowledgement was already sent, send it again.

You can also set it before saving: while entering an order, each line shows **Price per pallet**
under it ([Enter a sales order](enter-a-sales-order.md)). Both need `orders.edit` and
`prices.edit` (Order desk, Manager, Admin).

## Steps

1. Press **Edit charges** (or **Add charge** while entering an order).
2. For each charge, pick what it is in the first box to fill its description and usual price, then change
   either if this one differs. Leave **Other charge** and type a description ("e.g. Print plates") and
   value for anything else. The list is **Charge items** on
   [Code tables](../general/code-tables.md); with none there, the box doesn't show.
3. Tick **Every shipment** for a charge billed with each shipment; leave it unticked to bill it
   once, with the next shipment.
4. **Add charge** for another; the bin button removes one.
5. For freight, click **Work out freight**: it takes the pallets on the order's lines and the zone
   the ship-to is in, and shows what the [rate card](../despatch-finance/freight-setup.md) gives.
   Change the pallets or the **Service** (standard, heavy, rush) if need be, then click **Add … freight**.
   It is a charge like any other, on the freight [charge item](../despatch-finance/income-accounts-and-charge-items.md):
   type over it if the real price differs. Nothing is added by itself.
   The button shows once the rate card has a zone, to staff who see prices.
6. Press **Save charges**.

## Good to know

- The charge item decides which income account the charge's invoice line goes to
  ([income accounts and charge items](../despatch-finance/income-accounts-and-charge-items.md)). It
  isn't printed; the description is.
- An item's **first order** fills in the one-time charges from its quote (plates, dies, tooling), each as
  its charge item ([which one](../despatch-finance/income-accounts-and-charge-items.md)). A charge priced per quantity break is offered at the amount for the line's quantity,
  and follows the quantity until you type over it; one that charges nothing at that quantity is
  left off.
- Charges already invoiced are listed as "Already invoiced" and can't be changed here: correct
  them with a credit note ([Invoices](../despatch-finance/invoices.md)).
- Each charge on the panel shows **Once** or **Every shipment**, and **Invoiced** once billed.
- Charges are billed on the order's shipment invoices, so they need a line still open that is
  not **Make only**. Once nothing is left to ship, a new or changed charge would never be
  invoiced and is refused: put it on a [manual invoice](../despatch-finance/raise-a-manual-invoice.md)
  instead. Charges still waiting can only be removed then.
- If the charges change while you have **Edit charges** open (a shipment invoices one, or
  someone else edits them), saving is refused: close the dialog, open it again and check.
- The acknowledgement lists the one-time charges billed on the first invoice.

## Coming from the old system

Replaces the order's extra charges on Sales Order (`PCKt014`). Quote charges are billed on the
order ([departures](../../../../docs/departures.md), "Quote charges are billed on the
order").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [A sales order](sales-order-record.md)
