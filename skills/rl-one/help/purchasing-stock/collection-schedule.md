---
title: Collection schedule
summary: PO lines due in over a date range, with their sales orders, pallets and area; set collection statuses and plan collections onto trips.
screens: ["/collection-schedule"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Collection schedule

Purchase order lines still to come in, by the day they are due: the sales order each is for,
and the pallets and area to make room for. Use it to plan collections from suppliers and to
know what is arriving.

## Where

Purchasing → Tracking → **Collection schedule**. Needs `purchasing.view`. Setting statuses needs
`purchasing.edit`; putting a line on a trip needs `despatch.edit`.

## What it shows

Filters: **Due from**, **Due to**, **Supplier** (by name), **PO type**, a tick box for each collection status
(On order, Ready, Collected, Late), and **Sort by** (Due date, Customer, Zone or Trip; Zone groups the lines under each zone).

Columns: **Due**, **PO line**, **Supplier**, **Zone**; the sales order it is
for: **Customer** (code and name), **Sales order**, **Order due** and **Customer PO**; then **PO status**,
**Part**, **Description**, **To come**, **Area**, **Pallets**, **Collection** (status), **Trip** and
**Trip date**. **Part collected** is there only while a trip has fetched part of a line. The footer
totals lines, pallets and area, and says how many lines have no pallet count (—): the item has
no pallet quantity, or the board's flute no sheets per stack, to work it out from. Click a heading to sort by it (not while sorted by **Zone**, which
groups the lines). The CSV has every column, whatever the screen leaves out to fit.

## Set collection statuses

1. Change the **Collection** status on each line: **On order**, **Ready**, **Collected** or
   **Late**.
2. Click **Update statuses (N)** and confirm "Update amended statuses?".

Late is set by you; RL One does not work it out from the due date.

## Plan a collection

In the **Trip** column, choose a collection trip for the line ("Not on a trip" until then), or
a planned delivery trip under **Delivery trips (collection stop)** to have a delivery run
collect it on the way ([collection stop on a delivery trip](../despatch-finance/collection-stops.md)).
A line is on one trip at a time. The
trip itself is planned on Delivery and invoicing → Trucks and drivers → **Trips**, then **Collection trips** (see the
[delivery and invoicing area](../despatch-finance/README.md)). Marking the trip done records what each line
collected and sets it **Collected** once nothing is left.

## A second collection

If a trip collects only part of a line, **Part collected** says which trip and how much is
left, and its **Trip** box shows "Rest not on a trip": put it on another trip. Each done trip keeps what it collected. The goods themselves are booked in on
[Receive goods](receive-goods.md) or [Receive by supplier](receive-by-supplier.md), as a
separate receipt for each collection.

## Good to know

- **Download CSV** exports the schedule.

## Coming from the old system

Replaces Purchase Delivery Schedule (`PCKe019`) and its UpdateStatus. Collection trips
(`PCKm031`) are ordinary trips with planned, out and done; booking in is done on goods in.

## Related

- [PO chase list](chase-late-purchase-orders.md)
- [Receive goods](receive-goods.md)
