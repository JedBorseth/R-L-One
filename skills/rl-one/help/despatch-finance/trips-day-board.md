---
title: Trips day board
summary: One day of our own truck's deliveries: the trips, their stops and load, and the BOLs still waiting for a trip.
screens: ["/trips"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
---

# Trips day board

Where the day's deliveries on our own trucks are planned: what goes on each trip, in what
order, and whether it fits.

## Where

Delivery and invoicing → Trucks and drivers → **Trips**. Needs `despatch.view`; building trips needs
`despatch.edit` (Order desk, Production / Planning, Warehouse / Shipping, Manager, Admin). The tabs
at the top switch between **Day board**, **All trips**, **Delivery schedule**, **By day** and
**Collection trips**.

## What's on it

- The day, with arrows for the day before and after, a date box and **Today**.
- When the day has trips, **Print pick lists**, **Print drop lists** and **Print … BOLs**: the
  paperwork of every trip that day in one print. The number of BOLs is what prints: a cancelled
  one that came back from its trip isn't counted
  ([pick and drop lists](trip-pick-and-drop-lists.md#a-whole-day-at-once)).
- **Waiting for a trip (n)**: BOLs of this date going on our own truck that are on no trip, and
  any that [came back undelivered](not-delivered.md) by then ("Came back from RT-…", with why).
  One taken off a trip after it shipped waits here too, on every day, as "Shipped, not on a
  trip: taken off RT-…", until it is on another. One with its signed copy uploaded or on file has
  arrived, so it isn't listed. Each has **Add to trip**: any planned trip from
  today on, or **New trip**. To add several at once, tick them (or **All**) and press **Add 3 to
  trip**: a planned trip of this day, or **New trip**. One planned for a trip shows "Planned for
  RT-…". Each trip in these menus says how many pallet spaces it has free. A BOL the supplier
  delivers straight to the customer (a drop-ship) never waits here.
- **Left from earlier days**, on today's board, only when there is something: a line for each day
  ("From 12/31/26: 3 loads not on a trip, 2 trips still out, 1 trip not started"). Click the day to open it: put each load
  on a trip with **Add to trip**, press **Truck is back** on a trip that is, and **Move** the stops of a trip that never
  left to another trip, then **Delete** it: until then it stays on its driver's phone. Loads are counted for
  14 days; a trip until it is back.
- **Trips**: a card per trip. Buttons **Plan the day** and **New trip** at the top. A trip
  number clicked elsewhere (an order, a BOL, the delivery schedule) opens the board on its day
  with its card outlined and scrolled to.

## A trip card

- Trip number (RT-…), status (Planned, Out or Done), truck, driver ("No driver yet") and
  leaving time.
- **Load check**: Pallet spaces (those on the floor × how many high they stack) and Weight against the truck's. The
  card turns red when over. **Weight (estimated)** means some of it is worked out from the items'
  blanks, their board grade's weight and their pallets, because the goods have no BOL yet or the
  BOL has no gross weight. **Weight unknown for 2 stops** means the load weighs more than the
  "at least" shown: put the gross weight on those BOLs, or the board grade's weight in Setup →
  Board grades.
- An amber warning when its **driver is on two trucks at once**, or its truck on two trips, naming
  both trips and when the other runs. Change the driver, the truck or the time; RL One doesn't stop you.
- An amber warning when it is back after **Trucks back by** in
  [transport setup](transport-setup.md).
- Warnings when the truck lacks a tail lift or isn't a short vehicle for a site that needs one.
- **Stops**, in driving order: customer (a link to the customer), BOL, ETA, delivery window (and how late, if it will
  miss it), **Shipped** (a stop is a BOL already made) or, once recorded, how the delivery went,
  **Not delivered** once the truck has left ([a load that came back](not-delivered.md)), a **Call ahead** tick for when the
  customer was rung, the spots the stop takes, up and down arrows, **Move** (to another planned trip, today's or a later day's) and a button to take it off. The
  appointment or morning/afternoon window and the tags set on the
  [delivery board](delivery-board.md) show on it. "Not on the map" when the ship-to has no
  location. Once a delivery is recorded, the stop shows when (with the date, when it isn't the trip's day), who received it and how many, and the
  ETAs of the stops after it move.
- **Move what's left to another truck**, on a trip that is out: when the truck can't finish
  ([details](trip-status.md)).
- **Collection stops**, marked as such among the stops, and **Add collection stop**
  ([collection stop on a delivery trip](collection-stops.md)).
- **Planned, not shipped yet (n)**: order lines planned on the trip, each with **Ship**, which
  makes its BOL over the board ([ship from the planning views](ship-from-planning.md)).
- **Open in Google Maps** (or one link per leg of up to nine stops): directions from the plant
  through the trip's BOLs and stops, then its planned order lines not shipped yet, and back. A
  stop with no address is listed under the buttons as not in Google Maps. **Pick list**, **Drop
  list**, **Print … BOLs** (the trip's BOLs in one print, in stop order) and **Driver view**.
- **Blind** marks a stop that ships [without our name](blind-bol.md).
- The speech bubble opens the trip's comments; the paperclip its files and history.
- Status buttons, which say where the truck is: **Truck has left** (the trip goes Out),
  **Truck is back** (Done), **Back to planned** and **Not back yet**; edit and delete. They
  don't ship anything: each line's **Ship** does that. **Truck has left** warns first when the
  trip has no stops, lines not shipped or too much on the truck ([details](trip-status.md)).

## Addresses not on the map

The line **… addresses not on the map** under the trips opens the list of every address with goods
to go there on our trucks that RL One can't place, whatever the day, the soonest first. Click
**Look it up**, copy the long link from the address bar once the place is open, paste it in the box
and **Save**. Do this before planning: a stop not on the map has no ETA and Plan the day leaves it
out. Needs `contacts.view`; saving needs `sales.edit`.

## Good to know

- Changing a customer's or delivery address clears its place on the map, so it comes back on this
  list until someone places it. A truck already out, and a finished trip, keep the address and the
  place they were sent to.
- Only a **Planned** trip can change; an Out trip is locked until it goes back to planned.
- ETAs, return time and km are estimates from straight-line distance times the road factor. The
  return time and km count the planned order lines not shipped yet as well as the BOLs.
  They need the plant and the ship-to on the map ([transport setup](transport-setup.md)).
- Carrier and customer-pickup BOLs never show here.

## Coming from the old system

Replaces Delivery Trips (`PCKm028`), which RL Packaging had switched off. RL One follows the
reference app rl-erp: three statuses instead of eight, and loads by truck spots and weight
rather than zone.

## Related

- [Build a trip](build-a-trip.md)
- [Plan the day](plan-the-day.md)
- [Collection stop on a delivery trip](collection-stops.md)
- [Ship from the planning views](ship-from-planning.md)
- [Truck has left and truck is back](trip-status.md)
