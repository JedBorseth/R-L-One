---
title: All trips
summary: Delivery trips across days, by status, truck and driver, with each trip's load and drops.
screens: ["/trips/list"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
---

# All trips

A list of delivery trips across days, for "what's still out?" or "what did truck ZZT1 do last
week?".

## Where

Delivery and invoicing → Trucks and drivers → **Trips** → **All trips**. Needs `despatch.view`.

## What's on it

Columns: Date, Leaves, Trip, Status, Truck, Driver, Pallets (against the truck's), Drops,
Weight (lb) and Print (Pick list, Drop list).

Filters: **From** / **To**, **Status** (Outstanding by default, meaning Planned or Out; or All,
Planned, Out, Done), **Truck** and **Driver**.

## Good to know

- Collection trips are listed apart, on [Collection trips](collection-trips.md).
- Click a trip to go to its day on the day board.

## Coming from the old system

Like the trips summary of Delivery Trips (`PCKm028`).

## Related

- [Trips day board](trips-day-board.md)
