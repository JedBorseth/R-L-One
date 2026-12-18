---
title: Delivery requirements
summary: Open order lines due for despatch between two dates, stock or not; reschedule them and note the order.
screens: ["/despatch/requirements"]
roles: [purchasing, manager, admin, sales, production, readonly]
---

# Delivery requirements

What is due to go out, whether or not it is made yet. Use it to see the week ahead, move due
dates the customer has changed and leave notes on orders.

## Where

Despatch and invoicing → **Delivery requirements**. Needs `despatch.view`; rescheduling and
adding notes need `despatch.edit`.

## What's on it

**Due for despatch**: one row per open order line or call-off instalment. Columns: Note,
Customer PO / order, Customer, Deliver to (name and city), Post code, Customer ref, Item, Draft note, Quantity,
Pallets, and Value when **Show order value** is ticked (needs `prices.view`).

Filters: **Customer**, **Due from**, **Due to**, and **Report**:

- **All requirements**.
- **Despatch note not printed**: lines on no open draft note.
- **Despatch not confirmed**: lines on an open draft, with its number in Draft note.

**Rep** and **Starred only** narrow it to one rep's customers or the orders you starred; the star on
a row follows its order ([Follow orders to delivery](../sales/follow-orders.md)).

The **Despatch** button goes to the [Despatch screen](despatch-screen.md).

## Reschedule lines

1. Tick the lines the customer moved.
2. In the bar at the bottom, set **New due date** and click **Reschedule**.
3. RL One says "… lines rescheduled to …".

## Note an order

1. Click the note icon on a row. **Notes on order …** lists the notes so far.
2. Type in **Add a note** and click **Add note**.

## Coming from the old system

Replaces Delivery Requirements (`SOPe017`), with its three report types.

## Related

- [Delivery schedule](delivery-schedule.md)
- [Balance list](balance-list.md)
