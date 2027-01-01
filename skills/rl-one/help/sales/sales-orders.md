---
title: Sales orders
summary: The order book: every customer order, what it is worth, what is left to ship, where production has got to, a rep's own orders and what is due this week, and which acknowledgements still need sending.
screens: ["/orders"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
words: [find an order, order list]
---

# Sales orders

The order book. Find an order, see what is open and late, and start a new one.

## Where

Sales → **Sales orders**. Needs `orders.view` (every role but Driver). Typing "so" or "order" in
the command palette jumps here.

## What it shows

Four figures across the top: **Open orders**, **Outstanding value** (what is left to ship),
**Orders this month** (against the same days of last month, with the last six months; cancelled ones left out; click it for those
orders) and **Overdue lines**. Without `prices.view` the
money figures are left out. [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list)
folds them away.

Five tabs:

- **Open**: orders with something left to ship (the default).
- **Due this week**: open orders with a line due in the next 7 days, and late ones.
- **To acknowledge**: open orders whose acknowledgement was never sent, or that changed since it
  was.
- **Orders taken**: every order but the cancelled ones, as the figures of orders taken count them.
- **All orders**: open, complete and cancelled.

Beside them:

- **Whose orders**: **My orders** (the orders of customers whose rep you are), **All reps**, one
  rep, or **No rep**. A sales rep opens on My orders; everyone else on All reps. You are a rep
  when an admin sets your **Sales rep** in [User preferences](../general/user-preferences.md).
- **Starred only**: just the orders you starred ([Follow orders to delivery](follow-orders.md)).
- A date range for when orders were placed: Today, This week, This month, Last 30 days, Last 90
  days, Last 12 months, Any time.

To check a rep's week: **Due this week**, then pick the rep (or My orders), and read the
**Production** column.

| Column | What it is |
| --- | --- |
| Star | Click to follow the order, again to stop. Starred rows are highlighted. |
| Customer PO | The customer's PO number, with our order number beside it. |
| Order | Our order number. |
| Customer | The account. |
| Rep | The customer's sales rep. |
| Ordered | The order date. |
| Next due | The earliest date still to ship. |
| Status | Open, **Late** (open and past its next due date), Complete or Cancelled. Complete means all shipped; **Closed short** replaces it when a line was closed before all of it shipped, and **Shipped, not all delivered** while a load was short, refused or came back. |
| Production | How far an open order has got: Waiting for materials, Waiting for production, In production, Ready to ship or Part shipped, as [Orders by stage](../general/dashboard-panels.md#orders-by-stage) decides. Blank once the order is closed. |
| Acknowledgement | Not sent, Sent, or Changed since sent. Blank on a complete order, and on a cancelled one the customer was never sent one for. |
| Price check | **Price typed** (an open line at a price nothing on file gives) **On price hold** (held for a price dispute) and **Waiting for payment** ([paid for before it ships](orders-paid-before-shipping.md)). |
| Lines | How many lines. |
| Value, Outstanding | Hidden without `prices.view`. |

**Search orders, customers, POs…** finds an order by any of those, including a customer PO given
for one line only. Filter by **Customer**,
**Status**, **Production**, **Acknowledgement** and **Price check**; click a heading to sort. Click a row to open the order
([A sales order](sales-order-record.md)).

To go through typed prices, filter **Price check** by **Price typed** and open each order: re-price
the line from file, or leave it if the price is right
([typed prices](how-a-line-is-priced.md#typed-prices)). To see what is
[held for a price dispute](hold-for-a-price-dispute.md), go to **All orders** (a held order may have
shipped) and filter by **On price hold**.

## Actions

- **New order** (`orders.edit`: Sales / CSR, Order desk, Manager, Admin): see
  [Enter a sales order](enter-a-sales-order.md).
- Tick orders, then **Email acknowledgements** in the bar at the bottom: one email for each
  customer, each shown to you before it goes. The ticks show for staff who may email them
  (`orders.edit`, `prices.view` and `contacts.view`). See
  [Email several](order-acknowledgement.md#email-several).
- **Print acknowledgements**: a batch by order number and date range. See
  [Send an order acknowledgement](order-acknowledgement.md).

## Good to know

- An order is **Complete** when every line has shipped or closed, **Cancelled** when every line
  was cancelled.
- A line with call-offs is late when its next unshipped instalment's date has passed.
- The Dashboard's "orders taken" figures open **Orders taken** for today, this week or this
  month, everyone's: as many orders as the figure says. **My orders
  this week** opens Due this week.
- The figures across the top are for the whole order book, whoever's orders the list shows.
- **Export CSV** includes the Rep and Production columns.

## Coming from the old system

Replaces the order list of Sales Order (`PCKt014`). RL One leads with the customer's PO
([departures](../../../../docs/departures.md), "The customer's PO comes first").

## Related

- [Follow orders to delivery](follow-orders.md)
- [Order schedule](order-lines.md)
- [Enter a sales order](enter-a-sales-order.md)
