---
title: Outstanding orders by customer
summary: Each customer's open order lines, totalled per customer, by outstanding value or free stock.
screens: ["/reports/outstanding-orders-by-customer"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Outstanding orders by customer

The order book grouped by customer, with a total for each.

## Where

Reports → Order reports → **Outstanding by customer**. Needs `orders.view`. Values show only with
`prices.view`.

## Steps

1. Set **Customer from** / **Customer to** and **Due from** / **Due to**, or leave them blank.
2. **Show**: **Outstanding value** or **Free stock**.
3. **Download CSV** or **Print**.

Each customer is a group of its lines (Due, Customer PO, Order, Item, Description, Ordered
qty, Shipped, Outstanding, and Value (C$) or Free stock) with its total.

## Good to know

- Values are in Canadian dollars; a US dollar order counts at its own exchange rate.
- Line by line with routing is the [Outstanding orders](outstanding-orders.md) report.

## Coming from the old system

Replaces Outstanding Orders by Customer (`SOPp022`).

## Related

- [Orders due](orders-due.md)
