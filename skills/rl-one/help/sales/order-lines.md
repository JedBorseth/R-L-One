---
title: Order schedule
summary: Every line of every order, filtered by customer, status, due date and order date: what is outstanding and when it is due.
screens: ["/order-lines"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Order schedule

Every order line, not grouped by order: what is ordered and when it is due. Use it to answer "what is outstanding for ZZACME",
"what is due next week" or "what did we take last month".

## Where

Sales → **Order schedule**. Needs `orders.view` (every role but Driver).

## What it shows

Each line shows:

| Column | What it is |
| --- | --- |
| Star | Click to follow the line's order, again to stop ([Follow orders](follow-orders.md)). |
| PO / order | The customer's PO, our order number and line number; click to open the order. |
| Customer | The account. |
| Item | The item (with its version), or the part. |
| Description | What it is. |
| Customer ref | What the customer calls the item (BOX32), from the item. |
| Qty, Shipped, Outstanding | Ordered, shipped so far, still to ship. |
| Outstanding value, or Line value | With **Outstanding only** ticked, what is left to ship is worth, as the dashboard adds up late lines. Otherwise the whole line's value. The CSV has both. In the order's currency: US dollars are marked USD. Hidden without `prices.view`. |
| Due | The next date to ship (the next call-off's, for a line with call-offs). |
| Job | Its works order. |
| Status | Open, Late (still to ship and past its date), Complete or Cancelled. |

## Filters

- **Customer**: type any part of the name or the code and pick it.
- **Status**: Open, Complete, Cancelled.
- **Due from** / **Due to**.
- **Ordered from** / **Ordered to**.
- **Rep**: one rep's customers, or **My customers**.
- **Starred only**: lines of the orders you starred.
- **Outstanding only**: on by default; untick to list every line.
- **Converted quotes only**: lines that came from a quote converted to an order.

The filters are kept in the page address, so a view can be bookmarked or shared.

## Good to know

- The coloured dots after an item are its [item flags](../estimating/item-flags.md); hover over one for its name.
- Every line that matches is listed: more load as you scroll.
- For printable outstanding-orders reports with totals by customer, use Reports →
  **Outstanding orders** or **Outstanding by customer**.

## Coming from the old system

Covers the old system's outstanding orders, orders by date and outstanding orders by customer
enquiries. RL One called this screen Order lines until staff renamed it Order schedule; the
address is still `/order-lines`.

## Related

- [Follow orders to delivery](follow-orders.md)
- [Sales orders](sales-orders.md)
- [A sales order](sales-order-record.md)
