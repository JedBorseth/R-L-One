---
title: Ship a trip's drops
summary: Make the BOLs for order lines planned on a trip from the trip card, line by line, straight onto the trip.
screens: ["/trips", "/despatch"]
roles: [purchasing, manager, admin]
---

# Ship a trip's drops

When order lines were planned onto a trip before they shipped, ship them from the trip so
each BOL lands on it as a stop.

## Where

A trip's card on **Trips** → **Planned, not shipped yet** → **Ship** on each line. Needs
`despatch.edit`.

## Steps

1. Click **Ship** on a line of the trip card.
2. The customer's other lines planned on the trip, going to the same delivery address, are
   listed ticked with it. Untick any not going and click **Next: quantities**. (A lone line
   goes straight to the next step.)
3. The **Create BOL** form opens over the trip board: check the quantities and pallets (change
   them for a part load) and click **Ship and invoice**, or save a draft and confirm it later.
4. The BOL goes on the trip as its last stop, marked **Shipped**, and opens in a panel to print.
   Repeat for the next address or customer.

## Good to know

- The trip must still be **Planned** for the BOL to go on it, and the BOL must go on our own
  truck. On a trip that has left, **Ship** still works but the BOL ships without a trip.
- A planned line leaves the trip once it is shipped in full.
- Shipping links can still open the Shipping screen for one trip and customer
  (`/despatch?trip=…&customer=…`): it lists only those lines, with a banner, and **Show all
  lines** goes back to every customer.
- A trip doesn't raise its own shipments: someone makes the BOLs when the goods are loaded.

## Coming from the old system

Like the trip "Desp" button of Despatch By Customer (`PCKt009`).

## Related

- [Ship from the planning views](ship-from-planning.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
