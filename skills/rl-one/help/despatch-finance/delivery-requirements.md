---
title: Delivery requirements
summary: Open order lines due to ship between two dates, stock or not; reschedule them, note the order, and print or export the list.
screens: ["/despatch/requirements"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery requirements

What is due to go out, whether or not it is made yet. Use it to see the week ahead, move due
dates the customer has changed and leave notes on orders.

## Where

Delivery and invoicing → Shipping lists → **Delivery requirements**. Needs `despatch.view`; rescheduling and
adding notes need `despatch.edit` (Order desk, Production / Planning, Warehouse / Shipping, Manager,
Admin).

## What's on it

**Due to ship**: one row per open order line or call-off instalment. Columns: Due, Note,
Customer PO, Order / line, Call-off (only when a line in the list is a call-off), Customer ref,
Code, Customer, Deliver to (name and city), Post code, Item, Description, Draft note (only when a line is on one), Quantity,
Pallets, and Value when **Show order value** is ticked (needs `prices.view`).

Filters: **Customer**, **Due from**, **Due to**, and **Report**:

- **All requirements**.
- **BOL not printed**: lines on no open draft note.
- **Shipment not confirmed**: lines on an open draft, with its number in Draft note.

**Rep** and **Starred only** narrow it to one rep's customers or the orders you starred; the star on
a row follows its order ([Follow orders to delivery](../sales/follow-orders.md)).

The **Shipping** button goes to the [Shipping screen](despatch-screen.md).

## Print or export the list

- **Print list** opens a PDF of every row that matches the filters, landscape, with the filters
  in words above it; **Print** or **Download PDF** from there. It waits until every row has
  loaded. The printed list has its own columns: Due, Notes (how many the order has),
  Order, Customer PO, Customer, Del no (the delivery address's number), Deliver to, Post code,
  Customer ref, Item, Draft note, Quantity and Pallets, and Value when **Show order value** is
  ticked. Value has no total: each order's value is in its own currency, and a US dollar one says USD
  with the Canadian beside it.
- **Export CSV** saves every row that matches as a file Excel opens, with each of those fields
  in its own column, and a call-off's number and reference. Value and its currency are left out without `prices.view`.

Every row that matches is listed. Print list and Export CSV wait until all have loaded.

## Reschedule lines

1. Tick the lines the customer moved.
2. In the bar at the bottom, set **New due date**. When it is later for any line, pick **Why it
   moves** and tick **Customer told** if they know. Production / Planning and
   Warehouse / Shipping always pick why. Click **Reschedule**.
3. RL One says "… lines rescheduled to …". When some of them are planned on a delivery trip
   it adds how many, and that they stay on it: move them on the
   [delivery schedule](plan-an-order-line-onto-a-trip.md) if the trip's day no longer suits.

On-time shipping still counts from the day first promised, unless you pick **Customer asked** or
**Date was entered wrong**. The order line and the job show what was promised and whether the
customer was told, with **Mark told** for later.

## Note an order

1. Click the note icon on a row. **Notes on order …** lists the notes so far.
2. Type in **Add a note** and click **Add note**.

## Coming from the old system

Replaces Delivery Requirements (`SOPe017`), with its three report types, its Print (the
Delivery Requirements By Date Report) and its Export.

## Related

- [Delivery schedule](delivery-schedule.md)
- [Balance list](balance-list.md)
