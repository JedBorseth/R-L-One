---
title: Print a trip's pick and drop lists
summary: Print the loading list (last drop first, with pallets and locations) and the driver's stop list for a trip.
screens: ["/trips/$tripNo/print", "/trips", "/trips/list"]
roles: [purchasing, manager, admin, sales, readonly]
---

# Print a trip's pick and drop lists

Two one-page sheets for each trip: one for the people loading, one for the driver.

## Where

A trip card on **Trips** → **Pick list** or **Drop list**; or the Print column on **All
trips**. Needs `despatch.view`.

## Pick list

The goods in **loading order**, the last drop first, so the first drop comes off the truck
first. For each BOL line, the pallets it was shipped from and where they are. Then the
order lines planned on the trip (not shipped yet) with the pallets to pick: the job's first,
then free stock, oldest first. Stock already at the customer is left out. When two lines
share a pallet, the second lists what the first leaves on it.

A [collection stop](collection-stops.md) shows as **PICK-UP** in its place, with what to
collect and how many pallets to leave room for.

## Drop list

The stops in driving order: estimated arrival, address, window, call-ahead, delivery
restrictions, PO and BOL, pallets, weight, and a column for who received it. A collection
stop is a **PICK-UP** row: the supplier, its address, the PO lines and pallets to collect.

## Steps

1. Open the list from the card.
2. Click **Print**.

## Good to know

- Each sheet fits one letter page.
- A driver using driver mode has the same stops on the phone; the drop list is the paper
  back-up.

## Related

- [Trips day board](trips-day-board.md)
