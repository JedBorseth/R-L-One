---
title: Sales orders
summary: The order book: every customer order, what it is worth, what is left to ship, and which acknowledgements still need sending.
screens: ["/orders"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Sales orders

The order book. Find an order, see what is open and late, and start a new one.

## Where

Sales → **Sales orders**. Needs `orders.view` (every role but Driver). Typing "so" or "order" in
the command palette jumps here.

## What it shows

Four figures across the top: **Open orders**, **Outstanding value** (what is left to ship),
**Orders this month** (with the last six months) and **Overdue lines**. Without `prices.view` the
money figures are left out. [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list)
folds them away.

Three tabs:

- **Open**: orders with something left to ship (the default).
- **To acknowledge**: open orders whose acknowledgement was never sent, or that changed since it
  was.
- **All orders**: open, complete and cancelled.

Beside them, a date range for when orders were placed: Today, This week, This month, Last 30
days, Last 90 days, Last 12 months, Any time.

Next to it, **Rep** shows one rep's customers (or **My customers**) and **Starred only** the orders
you starred ([Follow orders to delivery](follow-orders.md)).

| Column | What it is |
| --- | --- |
| Star | Click to follow the order, again to stop. Starred rows are highlighted. |
| Customer PO | The customer's PO number, with our order number beside it. |
| Order | Our order number. |
| Customer | The account. |
| Ordered | The order date. |
| Next due | The earliest date still to ship. |
| Status | Open, **Late** (open and past its next due date), Complete or Cancelled. |
| Acknowledgement | Not sent, Sent, or Changed since sent. |
| Lines | How many lines. |
| Value, Outstanding | Hidden without `prices.view`. |

**Search orders, customers, POs…** finds an order by any of those. Filter by **Customer**,
**Status** and **Acknowledgement**; click a heading to sort. Click a row to open the order
([A sales order](sales-order-record.md)).

## Actions

- **New order** (`orders.edit`: Sales / CSR, Manager, Admin): see
  [Enter a sales order](enter-a-sales-order.md).
- **Print acknowledgements**: a batch by order number and date range. See
  [Send an order acknowledgement](order-acknowledgement.md).

## Good to know

- An order is **Complete** when every line has shipped or closed, **Cancelled** when every line
  was cancelled.
- A line with call-offs is late when its next unshipped instalment's date has passed.
- The Dashboard's "orders taken" figures open this list for today or this month.

## Coming from OrderlineBOX

Replaces the order list of Sales Order (`PCKt014`). RL One leads with the customer's PO
([departures](../../../../docs/orderline-departures.md), "The customer's PO comes first").

## Related

- [Follow orders to delivery](follow-orders.md)
- [Order lines](order-lines.md)
- [Enter a sales order](enter-a-sales-order.md)
