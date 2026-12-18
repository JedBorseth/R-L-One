---
title: Despatch a trip's drops
summary: Make the BOLs for order lines planned on a trip, customer by customer, straight onto the trip.
screens: ["/trips", "/despatch"]
roles: [purchasing, manager, admin]
---

# Despatch a trip's drops

When order lines were planned onto a trip before they shipped, despatch them from the trip so
each BOL lands on it as a stop.

## Where

A planned trip's card on **Trips** → **Planned, not shipped yet** → **Despatch …** (one button
per customer). Needs `despatch.edit`.

## Steps

1. Click **Despatch ZZACME** on the trip card.
2. The Despatch screen opens with a banner "Despatching RT-… for ZZACME", listing only the
   lines planned on the trip, with the first delivery address's lines ticked.
3. Click **Create despatch…**, check the quantities and click **Despatch and invoice** (or
   save a draft and confirm it later).
4. The BOL goes on the trip as its last stop. Repeat for the next address or customer.

## Good to know

- The trip must still be **Planned**, and the BOL must go on our own truck.
- A planned line leaves the trip once it is despatched in full.
- **Show all lines** takes the Despatch screen back to every customer.
- A trip doesn't raise its own despatches: someone makes the BOLs when the goods are loaded.

## Coming from the old system

Like the trip "Desp" button of Despatch By Customer (`PCKt009`).

## Related

- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
