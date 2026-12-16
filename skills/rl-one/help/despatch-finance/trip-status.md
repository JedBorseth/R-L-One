---
title: Send out and finish a trip
summary: Move a trip from Planned to Out when the truck leaves, and to Done when it is back.
screens: ["/trips", "/trips/list"]
roles: [purchasing, manager, admin]
---

# Send out and finish a trip

A trip is **Planned** while it is built, **Out** once the truck has left, and **Done** when
it is back at the plant.

## Where

The trip's card on **Trips**. Needs `despatch.edit`.

## Steps

1. When the truck leaves, click **Send out**. The trip is locked: no stops, truck or driver
   changes.
2. When it is back, click **Mark done**.

Other buttons: **Back to planned** (an Out trip, to change it) and **Reopen** (a Done trip back
to Out).

## When drivers use driver mode

You may not need to touch the status at all:

- The trip goes **Out** with the driver's first recorded delivery.
- It is **Done** when every stop has a delivery recorded.
- A trip with deliveries can't go back to planned.

## Good to know

- A trip with no stops can't be sent out.
- Marking a trip done (or deleting it) puts order lines planned on it that didn't ship back to
  unplanned. A planned line stays on a trip that has left.

## Related

- [Trips day board](trips-day-board.md)
- [Driver mode](driver-mode.md)
