---
title: Collection stop on a delivery trip
summary: Have a delivery trip call at a supplier on the way and bring purchase order lines back.
screens: ["/trips", "/driver", "/collection-schedule"]
roles: [purchasing, manager, admin, driver]
---

# Collection stop on a delivery trip

A delivery trip can stop at a supplier between drops and collect PO lines there, instead of
sending a separate collection trip.

## Where

Delivery and invoicing → Trucks and drivers → **Trips** → the trip's card → **Add collection stop**. Needs
`despatch.edit`; the list of PO lines to pick from also needs `purchasing.view`. The trip
must be **Planned**.

## Steps

1. Click **Add collection stop** on the trip's card.
2. Pick the **Supplier** and which address to **Collect from** (the supplier's own unless you
   choose another).
3. Under **Where on the trip**, choose which drop it comes after (or before the first).
4. Tick the PO lines to collect there (only lines with something left to collect show) and
   add notes if needed. Click **Save**.

The stop shows in the trip's stops marked **Collection stop**, with its PO lines and ETA.

## Change it

- The up and down arrows move it among the drops, as for any stop.
- **Edit** changes the address, the lines and the notes.
- **Take … off RT-…** removes it; its lines go back to not being on a trip.
- From **Purchasing → Collection schedule**, the **Trip** choice on a line also lists planned
  delivery trips: choosing one puts the line on that trip's stop at the supplier (or a new
  stop at the end of the trip).

## On the road

- The pick list and drop list show the stop in its place marked **PICK-UP**, with the
  supplier, address, PO lines and pallets; the pick list says how much room to leave.
- In driver mode the stop is among the drops with **Navigate**, **Call** and, per line,
  **Collected** or **Collected only part**, exactly as on a collection trip.
- The trip is done once every drop is delivered and every line collected. Marking it done in
  the office counts the lines not yet confirmed as collected.
- The goods are booked in on goods-in when the truck is back, as for a collection trip.

## Good to know

- A PO line is on one trip at a time, a collection trip or a delivery trip.
- Times and the Google Maps route include the stop when the supplier address is on the map
  (set the location on the supplier or its address). If not, the stop still works and says
  "Not on the map: time not estimated".
- The truck's pallet count is the most it carries at once: drops take pallets off, the
  collection stop puts its lines' pallets on.
- Once a line is collected the stop cannot be taken off, and the trip cannot go back to
  planned.
- A truck whose delivery trip has a collection stop is not "out collecting" in **Plan the
  day**; the planner leaves that trip as it is.
- You can also put PO lines on a trip from the [delivery board](delivery-board.md): **Add
  stop** → **Pick up a PO…**. That makes the same collection stop. Quick pick-ups and
  drop-offs added there show on the trip card as **Pick up** / **Drop off** stops; **Take
  off** sends one back to the trip's day on the board, and you change it on the board.

## Coming from the old system

The old system has no collection stops: collections go only on collection trips. This is a
new RL One feature; collection trips work as before.

## Related

- [Collection trips](collection-trips.md)
- [Collect from a supplier in driver mode](driver-collections.md)
- [Trips day board](trips-day-board.md)
- [Delivery board](delivery-board.md)
