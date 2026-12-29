---
title: Collection trips
summary: Runs on our own trucks to fetch purchase order lines from suppliers; list them and start one.
screens: ["/trips/collections"]
roles: [purchasing, manager, admin, readonly]
---

# Collection trips

A collection trip sends one of our trucks to pick up goods from suppliers (board, bought-in
boxes). It uses the same trucks, drivers and RT- numbers as delivery trips.

## Where

Delivery and invoicing → Trucks and drivers → **Trips**, then **Collection trips**
at the top. Needs `despatch.view`; making trips needs
`despatch.edit`.

## The list

Columns: Date, Leaves, Trip, Status, Truck, Driver, Pallets, Collections, Suppliers, Area
(ft² of board or blanks). Filters: **From** / **To**, **Status** (Outstanding, Planned, Out,
Done), **Truck**, **Driver**.

## Start a collection trip

1. Click **New collection trip**.
2. Set the **Day**, **Truck**, **Driver** (the truck's usual driver unless changed),
   **Leaves at** (empty for the first departure) and **Notes**. **Save**.
3. Put PO lines on it from **Purchasing → Collection schedule**, each line's trip box.
4. Open the trip to order the lines, set quantities and print the collection sheet
   ([one collection trip](collection-trip-page.md)).

## Good to know

- Only a line with something left to collect goes on a trip, and it is on at most one trip
  that has yet to collect it.
- Collection trips have no ETAs or Google Maps route: suppliers aren't on the map.
- Plan the day leaves out a truck on a collection trip that day.
- The collection schedule's statuses (On order, Ready, Collected, Late) are set by purchasing.

## Coming from the old system

Replaces Collection Trips (`PCKm031`). Statuses are Planned, Out and Done; booking in happens
on goods-in, not as a trip status.

## Related

- [One collection trip](collection-trip-page.md)
- [Collect from a supplier in driver mode](driver-collections.md)
