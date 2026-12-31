---
title: Print a trip's pick and drop lists
summary: Print or download the loading list (last drop first, with pallets and locations) and the driver's stop list for a trip, each a one-page PDF, or for every trip of a day in one print.
screens: ["/trips/$tripNo/print", "/trips/print", "/trips", "/trips/list"]
roles: [purchasing, manager, admin, sales, readonly]
---

# Print a trip's pick and drop lists

Two one-page sheets for each trip: one for the people loading, one for the driver. Each is a
PDF, shown on the page.

## Where

A trip card on **Trips** → **Pick list** or **Drop list**; or the Print column on **All
trips**. For a whole day, **Print pick lists** or **Print drop lists** at the top of **Trips**. Needs
`despatch.view`.

## Pick list

The goods in **loading order**, the last drop first, so the first drop comes off the truck
first. For each BOL line, the pallets it was shipped from and where they are. Then the
order lines planned on the trip (not shipped yet) with the pallets to pick: the job's first,
then free stock, oldest first. Stock already at the customer is left out. When two lines
share a pallet, the second lists what the first leaves on it.

The foot adds up the drops and their pallets, then the planned lines and theirs.

A [collection stop](collection-stops.md) shows as **PICK-UP** in its place, with what to
collect and how many pallets to leave room for.

## Drop list

The stops in driving order: estimated arrival, address, appointment or window, tags from the
[delivery board](delivery-board.md), **Blind load** when it ships without our name, call-ahead, delivery restrictions, the orders' special instructions, the **Driver only** note, PO and BOL, pallets, weight, and a column for who received it. A collection
stop is a **PICK-UP** row: the supplier, its address, the PO lines and pallets to collect.
Order lines planned on the trip that have no BOL yet follow, with address, PO and pallets.

## Steps

1. Open the list from the card. The page makes the PDF and shows it.
2. Click **Print** to print it, or **Download PDF** to save it. **Pick list** or **Drop list**
   at the top switches to the other sheet.

## A whole day at once

1. On **Trips**, go to the day.
2. Click **Print pick lists** or **Print drop lists**. The page makes one PDF of every trip that
   day, a page each. A trip with no stops yet is left out and named above the PDF.
3. Click **Print**, then **Drop lists** (or **Pick lists**) at the top for the other set.

**Print … BOLs** beside them prints the BOLs on the day's trips the same way, trip by trip in stop
order ([print a BOL](print-a-bol.md)). The same button on a trip's card prints that trip's.

## Good to know

- Each sheet is always one letter page. A long trip's sheet first closes up its spacing, then
  prints smaller, as small as it takes to fit; it never runs onto a second page.
- A driver using driver mode has the same stops on the phone; the drop list is the paper
  back-up.

## Related

- [Trips day board](trips-day-board.md)
