---
title: Truck has left and truck is back
summary: Press Truck has left when the truck leaves (the trip goes Out and is locked), and Truck is back when it returns (Done).
screens: ["/trips", "/trips/list"]
roles: [purchasing, manager, admin]
---

# Truck has left and truck is back

A trip is **Planned** while it is built, **Out** once the truck has left, and **Done** when
it is back at the plant.

## Where

The trip's card on **Trips**. Needs `despatch.edit`.

## Steps

1. When the truck leaves, click **Truck has left**. The trip goes **Out** and is locked: no
   stops, truck or driver changes.
   - If the trip has no stops, or order lines planned on it that haven't shipped, a warning
     lists those lines first (order, customer code, item and quantity still to ship). Click a
     line's **Ship** to ship it (the warning closes; press **Truck has left** again after),
     **Go back** to fix the trip, or **Truck has left anyway** to send it without them.
   - It warns too when there are more pallets or weight on the truck than it takes, or its driver
     or the truck is still out on another trip.
   - A trip with no stops can't leave, so its warning only has **Go back**.
2. When it is back, click **Truck is back**. The trip is **Done**.

Other buttons: **Back to planned** (an Out trip, to change it) and **Not back yet** (a Done trip
back to Out).

These only say where the truck is. Shipping (making the BOL and invoice) is each line's
**Ship** button ([ship from the planning views](ship-from-planning.md)); ship before the truck
leaves, so the BOLs go on the trip.

## When a truck can't finish

On the trip that is out, click **Move what's left to another truck**. Choose a trip planned that
day, or **New trip on** another truck with its driver and leaving time, check the reason ("Truck
broke down") and **Move them**. Every stop not recorded yet goes on that trip in the same order. On
the first trip they show as Not delivered with the reason; the BOLs and invoices don't change.

## When drivers use driver mode

You may not need to touch the status at all:

- The trip goes **Out** with the driver's first recorded delivery.
- It is **Done** when every stop has a delivery recorded, or is marked
  [not delivered](not-delivered.md).
- A trip with deliveries can't go back to planned.

## Good to know

- A trip with no stops can't leave: **Truck has left** warns and offers only **Go back**.
- Lines left unshipped when the truck leaves stay planned on the trip until it is back, then go
  back to unplanned. Shipping one after the truck has left doesn't put it on the trip.
- Marking a trip done (or deleting it) puts order lines planned on it that didn't ship back to
  unplanned. A planned line stays on a trip that has left.

## Related

- [Trips day board](trips-day-board.md)
- [Driver mode](driver-mode.md)
