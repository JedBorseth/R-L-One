---
title: Delivery schedule
summary: Open order lines due for delivery between two dates, with stock, where the job is, flags and the trip each is planned on.
screens: ["/trips/schedule"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery schedule

The planning view for deliveries: what's due, whether stock covers it, how far the job has got
and which trip it is on.

## Where

Delivery and invoicing → **Delivery schedule**, first in the section. It is also a tab at the top
of the **Trips** screens. Needs `despatch.view`;
planning lines onto trips needs `despatch.edit`.

## What's on it

**Orders due for delivery**: a row per delivery still owed (a call-off line has one per
instalment; what is [still to be called off](../sales/call-offs.md) has no day, so it isn't here). Columns: Due (red, with **Overdue** beside it, once its day has passed), Order, Customer, Deliver to (name and town), Post code, Zone, Customer
PO, Customer ref (what the customer calls the item), Item (its description under the number), Quantity, Pallets, Stock (the job's and the free stock earlier orders leave it; red when they don't cover it),
Where (the job's last machine with goods booked, "Not started", "Done", "Stock" or "No job"),
Flags (Late, Board to order, Board on order, Board late), Trip and **Ship**. The order, customer, item
and the job under Where are links; the arrow beside a trip (its **RT-…** once it has left) opens that day's trip board on the trip.

Deliveries still owed from before today come first. Untick **Overdue too** to leave them out; picking a
**Due from** leaves them out as well, until you tick it.

Filters: **Due from** / **Due to** (two weeks ahead until you pick), **Overdue too**, **Trips** (Planned or Unplanned), **Stock** (Sufficient or
Insufficient), **Sort by** (Due date, Customer, Zone, Trip), **Rep** (one rep's customers) and
**Starred only**. The star beside an order number follows it
([Follow orders to delivery](../sales/follow-orders.md)).

**Ship** on a row (the truck alone on a laptop) makes its BOL in a dialog over the table, with the customer's other lines on
the same trip ticked to go with it; the BOL then opens in a panel to print, and printing comes
back to the table ([ship from the planning views](ship-from-planning.md)). It needs
`despatch.edit`, and isn't printed or in the CSV.

**Board** (top right) shows the same deliveries as a drag-and-drop board with a lane per day
and trip ([Delivery board](delivery-board.md)); **Table** comes back here.

**Download CSV** and **Print** (a landscape PDF, with the filters printed under the title) give the rows shown.

## Good to know

- A line is **Late** when its day has passed, or when stock doesn't cover it and its job's
  last step is planned after the due date.
- Free stock is given to orders in due order, so the same boxes never cover two of them. The
  second order of an item shows only what the first leaves.
- Zone is the delivery address's, else the zone its post code maps to, else the account's.
- A post code with a colour in [Freight setup](freight-setup.md) tints its rows.
- Every line due in the range is listed, and with **Overdue too** every one from before it. **Download CSV** and **Print** wait until all have loaded.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Delivery Schedule (`PCKe014`).

## Related

- [Delivery board](delivery-board.md)
- [Ship from the planning views](ship-from-planning.md)
- [Plan an order line onto a trip](plan-an-order-line-onto-a-trip.md)
- [Delivery schedule by day](delivery-schedule-by-day.md)
