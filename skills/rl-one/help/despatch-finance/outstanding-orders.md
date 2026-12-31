---
title: Outstanding orders report
summary: Open order lines with quantity still to ship, with the free finished stock of each part, to print or download.
screens: ["/reports/outstanding-orders"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Outstanding orders report

Everything customers have ordered that hasn't shipped yet, line by line.

## Where

Reports → Order reports → **Outstanding orders**. Needs `orders.view`. Values show only with `prices.view`.

## Steps

1. Set **Due from** / **Due to** and **Customer from** / **Customer to** (chosen by name;
   they run in account code order), or leave them for everything. Choosing the first fills in the
   second, for one customer.
2. **Sort by**: Due date or Order date.
3. Tick **Part shipped only** for lines that have shipped some but not all.
4. Tick **Show routing** to add each job's route.
5. **Download CSV** or **Print** (a PDF). The printout lists the filters under the title.

## Columns

Due and Ordered (the sort date first), Customer PO, Order, Customer, Customer name, Item,
Description, Ordered qty, Shipped, Outstanding, Free stock, Value (C$) (with
`prices.view`), Job, and Routing when ticked.

## Good to know

- A line in [call-offs](../sales/call-offs.md) is due when its next release still to ship is; **Due
  from** / **Due to** go by that date too.
- Values are in Canadian dollars; a US dollar order counts at its own exchange rate.
- Free stock is the part's finished stock not held for a job or kit, so you can see what
  could ship now.
- For a per-customer total, use [Outstanding by customer](outstanding-orders-by-customer.md).

## Coming from the old system

Replaces Outstanding Orders (`PCKp050`).

## Related

- [Orders due](orders-due.md)
- [Delivery requirements](delivery-requirements.md)
