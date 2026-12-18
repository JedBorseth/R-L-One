---
title: Ship a trip's drops
summary: Make the BOLs for order lines planned on a trip, customer by customer, straight onto the trip.
screens: ["/trips", "/despatch"]
roles: [purchasing, manager, admin]
---

# Ship a trip's drops

When order lines were planned onto a trip before they shipped, ship them from the trip so
each BOL lands on it as a stop.

## Where

A planned trip's card on **Trips** → **Planned, not shipped yet** → **Ship …** (one button
per customer). Needs `despatch.edit`.

## Steps

1. Click **Ship ZZACME** on the trip card.
2. The Shipping screen opens with a banner "Shipping RT-… for ZZACME", listing only the
   lines planned on the trip, with the first delivery address's lines ticked.
3. Click **Create shipment…**, check the quantities and click **Ship and invoice** (or
   save a draft and confirm it later).
4. The BOL goes on the trip as its last stop. Repeat for the next address or customer.

## Good to know

- The trip must still be **Planned**, and the BOL must go on our own truck.
- A planned line leaves the trip once it is shipped in full.
- **Show all lines** takes the Shipping screen back to every customer.
- A trip doesn't raise its own shipments: someone makes the BOLs when the goods are loaded.

## Coming from the old system

Like the trip "Desp" button of Despatch By Customer (`PCKt009`).

## Related

- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
