---
title: On-time shipping
summary: Every delivery the dashboard's on-time figure counts, whether it was on time, late, not delivered or late and not all shipped.
screens: ["/reports/on-time-shipping"]
roles: [admin, manager, sales, purchasing, production, shopfloor, accounts, readonly]
---

# On-time shipping

The list behind **On-time shipping** on the dashboard: which deliveries were on time, and which
count against us.

## Where

Reports → Order reports → **On-time shipping**. Needs `despatch.view`. The dashboard's tile
opens it for this week.

## Steps

1. Set **Shipped from** and **To**. They start at the first of this month to today.
2. Narrow it to one **Customer** if you like.
3. Read the share at the top ("44% · 4 of 9 on or before due"), then the rows, those against us
   first.
4. **Download CSV** opens the same rows in Excel. **Print** opens a landscape PDF.

## What counts

A delivery is an order line, or one call-off of a line called off in instalments. Each counts once:

- **On time**: the last of it reached the customer on or before the day it was due.
- **Late**: it got there after that day, or is still on its way past it.
- **Not delivered**: refused, or it came back.
- **Late, not all shipped**: due before the **To** date with some still to ship, however old.
  **To ship** says how much. It counts whatever dates you pick, until the rest goes.

One that left and is not due yet is not counted until it arrives or its day passes.

## Good to know

- **Due** is the day first promised when we moved the date, unless the customer asked for the move
  or the first date was a mistake. For one not all shipped it is the day it is due now.
- With no delivery recorded, a carrier's load or a pickup counts as delivered the day it left.
- [BOLs](bols.md), **By shipped line** has a row for each load, so a line shipped in two loads is
  there twice and its count differs.
- Shipped and still to ship are as they stand today, also when the dates are in the past.

## Related

- [Dashboard panels and morning numbers](../general/dashboard-panels.md)
- [BOLs](bols.md)
- [Orders due](orders-due.md)
