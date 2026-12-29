---
title: Plan an order line onto a trip
summary: Put an open order line on a planned trip before it ships, so the load and pick list include it.
screens: ["/trips/schedule"]
roles: [purchasing, manager, admin]
---

# Plan an order line onto a trip

Reserve room on a trip for goods that haven't shipped yet, so the trip's load and pick list
count them.

## Where

Delivery and invoicing → Trucks and drivers → **Trips**, then **Delivery schedule**
at the top; the row's **Trip** column. Needs
`despatch.edit`.

## Steps

1. Set the dates and filter **Trips: Unplanned**.
2. In the row's Trip box, pick a planned trip. RL One says "Order … on RT-…".
3. To take it off, pick **Not planned**.
4. When the goods are loaded, ship them from the trip card
   ([ship a trip's drops](despatch-a-trips-drops.md)).

## Good to know

- The whole of what the line still owes is planned.
- It counts in the trip's load as its quantity over the item's pallet quantity, at least one
  pallet, and shows under the stops as "Planned, not shipped yet".
- It is on the trip's pick list with the pallets to pick.
- Once shipped in full it leaves the trip; its BOL then waits marked "Planned for RT-…".
- Deleting the trip or marking it done puts lines that didn't ship back to unplanned.
- Only Planned trips can take lines.
- The order shows the trip on the line, under its due date
  ([A sales order](../sales/sales-order-record.md)).
- Changing the line's due date doesn't move it by itself. Whoever
  [amends the line](../sales/amend-an-order-line.md) is told it is planned and can take it off
  the trip, which puts it back to unplanned here. Rescheduling from
  [Delivery requirements](delivery-requirements.md) leaves it on its trip.

## Coming from the old system

Like the schedule's trip column in `PCKm028s`.

## Related

- [Delivery schedule](delivery-schedule.md)
