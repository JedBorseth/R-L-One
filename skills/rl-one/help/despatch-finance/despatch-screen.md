---
title: The Shipping screen
summary: Lines ready to ship from stock, draft notes waiting to be confirmed, and the BOLs already made.
screens: ["/despatch"]
roles: [purchasing, manager, admin, sales, accounts, production, shopfloor, readonly]
---

# The Shipping screen

Where shipping starts: every open order line that has finished stock on a pallet, ready to go
on a BOL. Each BOL made here also raises its invoice.

## Where

Delivery and invoicing → **Shipping**. Anyone with `despatch.view` can look; ticking lines and
shipping needs `despatch.edit` (Order desk, Production / Planning, Warehouse / Shipping, Manager,
Admin).

## What's on it

Four figures across the top: **Lines ready**, **Value ready** (in Canadian dollars at order prices, stock on hand, each box counted once;
pieces instead of money without `prices.view`), **Pieces ready**, **Late lines ready** (past
due date) and **Shipped this week**: the BOLs dated Monday to Sunday of this week, with a link to them.
[Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
away.

Two tabs:

- **Ready to ship**: one row per open order line (or call-off instalment) with stock.
  Columns: Code, Customer (with its credit status, unless it is clear, and **Notify first** or **Invoice first** when [they ask for it](despatch-order-lines.md#notify-first-and-invoice-before-shipping)), Customer PO, Order / line
  (opens the order), Item, Description, Deliver to (the address and its city), Due, Days to go,
  Outstanding, Ready and Value ready (in the order's currency). **Call-off**, **Draft note**
  and **Back-to-back PO** are there only when a line in the list has one. Sorted by due date. Search and filter by customer or
  delivery address, and by **Rep** or **Starred only**; the star on a row follows its order
  ([Follow orders to delivery](../sales/follow-orders.md)). The figures above stay for everyone.
  **Ready** counts each box once: a line's own job stock, then the item's free stock, which goes
  to the line due first. "0 of 70 in stock" means the 70 are promised to orders due first. You
  can still tick that line and ship it before them. The number on the tab and **Lines ready**
  leave such lines out.
- **Draft notes**: drafts saved for picking and not yet confirmed (Draft, To go, Code,
  Customer, Deliver to, Lines, Quantity, Trip, and Printed: when it was, or "Not yet"). Open one to print or confirm it.

What has already shipped is on [BOLs](bols.md): **Past BOLs**, at the top, goes there.

## Picking lines

Tick lines to ship together; a bar at the bottom shows how many, the customer, the address and
the value, with **Clear** and **Create shipment…**. A tick is greyed out, with the reason on
hover, when a line can't join the ones already ticked:

- "The customer is on stop: shipping is refused".
- "One customer per BOL".
- "One delivery address per BOL: these lines go to …".

Only one instalment of a call-off line goes on a BOL: ticking another replaces it.

## Good to know

- A line appears only once its stock is on a pallet. Lines due but not made yet are on
  [Delivery requirements](delivery-requirements.md).
- A back-to-back line whose PO delivers to the customer shows even with no stock, with
  the PO under **Back-to-back PO** ([ship direct](ship-direct-from-supplier.md)).
- Opened from a trip's **Ship …** button, the screen lists only that trip's planned lines
  for that customer ([ship a trip's drops](despatch-a-trips-drops.md)); **Show all lines**
  goes back to everything.

- Opened with **Ship this order** on an order or a job, it lists only that order's lines, ticked;
  **Show all lines** goes back to everything.

## Coming from the old system

Replaces Despatch Order (`PCKt004`) and Despatch By Customer (`PCKt009`): one screen ships one
line or several lines of one customer to one address.

## Related

- [Ship order lines](despatch-order-lines.md)
- [Draft BOLs](draft-despatch-notes.md)
