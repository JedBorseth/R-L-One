---
title: Build a trip by hand
summary: Start a trip on a truck, put the day's waiting BOLs on it as stops, and put them in driving order.
screens: ["/trips"]
roles: [purchasing, manager, admin]
---

# Build a trip by hand

For a day with a few drops, or to adjust what Plan the day made.

## Where

Delivery and invoicing → Trucks and drivers → **Trips** (Day board). Needs `despatch.edit`.

## Steps

1. Go to the day with the arrows or the date box.
2. Click **New trip** (or **New trip** on a waiting BOL to start one with it).
3. Choose the **Truck**. **Driver** starts as "The truck's usual driver"; pick another or "No
   driver yet". **Leaves at**: leave empty for the first departure in the trip settings, or
   type a time like 07:30. Add **Notes**.
4. **Save**. RL One says "RT-… saved".
5. Under **Waiting for a trip**, use **Add to trip** on each BOL that goes on it,
   or tick several and press **Add 3 to trip**. They go after the stops it has.
6. Order the stops with the up and down arrows. Watch the ETAs and windows.
7. Check the load: the Pallets and Weight bars must not go red.
8. If a 48×96 sheet pallet takes two floor spots, change that stop's spots.

## Good to know

- A BOL is on one trip at most. Take it off a trip with the button on its stop: it then waits as
  "Shipped, not on a trip" on every day until it goes on another.
- To put a shipped BOL on another trip, today's or another day's, click **Move** on its stop (or
  **Add to trip** where it waits) and pick the trip. Its ship date and invoice don't change, so
  never change the ship date just to move the goods to another truck or day.
- A BOL cancelled, or moved to a carrier or pickup while its trip is planned, comes off it.
- A stop takes one floor spot per pallet on the BOL (at least one): the pallets recorded on the
  BOL, else the stock pallets it was taken from.
- A BOL with no gross weight, a planned order line and a collected PO line get an estimated weight.
  Where the board grade has no weight either, the trip says **Weight unknown** for how many, and
  shows "at least" the weight it knows: check those before the truck is full.
- RL One warns when you save a trip whose driver or truck is on another trip then, naming both, and
  when it will be back after the day's end. The trip is saved all the same.
- To change a trip's truck, driver, time or notes, click its edit button (Planned only).
- Delete a trip with its delete button (it asks first); only a Planned trip can be deleted, and
  its BOLs go back to Waiting for a trip.
- "Someone else has just changed its stops": the trip changed while you were moving its stops. Look at it
  again, then make your change.

## Related

- [Plan the day](plan-the-day.md)
- [Trips day board](trips-day-board.md)
