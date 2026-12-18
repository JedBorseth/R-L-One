---
title: A sales order
summary: One order's lines and what has shipped, its line changes, call-offs, despatches, invoices, charges, details and status link, and what you can do to each line.
screens: ["/orders/$orderNo"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# A sales order

Everything about one order. Open it from [Sales orders](sales-orders.md), a customer's Orders
tab, or any order number shown as a link. The address is `/orders/300052`.

## Where

Sales → Sales orders → click the order. Needs `orders.view`.

## The header

The customer's PO with our order number beside it, the status (Open, Late, Complete or
Cancelled), and the customer (a link to its record, with **Cash account** when set).

Buttons:

- **Add lines** (open orders, `orders.edit`): see [Add lines to an open order](add-lines-to-an-order.md).
- **Order acknowledgement** (or **Acknowledgement** once sent): see
  [Send an order acknowledgement](order-acknowledgement.md).

Under the header are the order's tabs, **Details**, **Documents**, **Comments**, **History** and
**Notes**. A tab with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md).

## Details

Figures: **Order value** (or **Ordered** quantity without `prices.view`), **Outstanding**,
**Next due** and **Open lines**.

Then the panels:

- **Lines**: #, Part, Ordered, Despatched, **To ship**, Price, Value, Due and Status, with the
  description, **Customer ref** (what the customer calls the item, BOX32) when the item has one,
  and the line's flags (Exact quantity, Disposable pallets…). Price and value are hidden without
  `prices.view`. Click a line to open its menu.
- **Line changes**: every quantity, due date and price amendment, newest first.
- **Kit on line n**: each kit's components and their progress (kits only).
- **Outwork**: items, or steps of their jobs, that suppliers do for this order.
- **Call-off schedules**: lines delivered in instalments ([Schedule call-offs](call-offs.md)).
- **Despatches**, **Returns** and **Invoices** raised for the order (for staff who may see them).
  Each BOL shows its number, the delivery trip it went on (**RT-105**, which opens that day's
  trip board on the trip) and its invoice, all links. **All despatches** and **All invoices**
  open those lists for this order only.
- **Purchase orders**: PO lines raised for the order, such as board for its jobs or bought-in
  goods: the PO, supplier, the order line and job it is for, quantity, due date and status (for
  staff with `purchasing.view`).
- **Details**: customer, account, order date, **Customer PO** (pencil to edit), acknowledgement
  (Not sent, sent date, or **Changed since sent**), **Delivery** (pencil to edit), entered and
  last change.
- **Customer status link**: [Send a customer an order-status link](order-status-links.md).
- **Charges**: plates, dies, pallets and other extras ([Charges on an order](order-charges.md)).

## The other tabs

- **Documents**: the customer's PO and other [files](../general/files-on-records.md) (needs the
  right to see contact details).
- **Comments**: the [conversation about the order](../general/comments-and-notifications.md).
- **History**: who changed what on the order.
- **Notes**: the **Special instructions** for this order only and, under them, the customer's
  **standing instructions** (what applies to every order, from the customer's record), when it
  has any.

## A line's menu

Shown to staff who may use each item:

| Item | What it does | Needs |
| --- | --- | --- |
| Open item n | Opens the item (spec). | |
| Amend quantity, date or price… | [Amend an order line](amend-an-order-line.md) | `orders.edit` |
| Edit PO, reference or description… | [Change an order's details](change-order-details.md) | `orders.edit` |
| Buy from a supplier… | Raises outwork or a bought-in PO for what is left to ship. | `purchasing.edit` |
| Roll back price increase… | [Roll an order back](roll-back-a-price-increase.md) | `prices.edit` |
| Cancel line… | [Cancel an order line](cancel-an-order-line.md) | `orders.edit` |

## Good to know

- An order can't be deleted. Cancel its lines instead; when every line is cancelled the order
  is Cancelled.
- A complete or cancelled order can't take new lines: enter a new order.
- "Order … doesn't exist" means the number is wrong; find it in the order book.

## Coming from the old system

Replaces the Sales Order screen (`PCKt014`): amend header and lines, add and cancel lines, and the
acknowledgement.

## Related

- [Sales orders](sales-orders.md)
- [Order lines](order-lines.md)
- [Despatch](../despatch-finance/despatch-screen.md)
