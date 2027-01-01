---
title: Stock lists (reports)
summary: Material stock list, minimum stock list, finished stock cover (usage, weeks of cover, maximum), customer stock status and customer stock retention, to filter, print and download.
screens: ["/reports/material-stock", "/reports/minimum-stock", "/reports/finished-stock-cover", "/reports/customer-stock-status", "/reports/customer-stock-retention"]
roles: [purchasing, production, manager, admin, shopfloor, accounts, estimating, sales, readonly]
---

# Stock lists (reports)

Quantity reports under **Reports** → **Inventory reports**. Each needs `stock.view`, filters on screen, prints and
downloads CSV.

## Material stock list

Board, rolls and other material: stock, on order and what open jobs still need. **Available =
stock − set aside + on order − required**; below zero is short. **Set aside** is board that came as
another size or grade than was ordered and that nobody has accepted.

**Required** is the sheets open jobs still need: of the item's stock sheet, the sheet a board
decision put the job on, or the custom sheet bought for the job. Board a job still has to buy is on
[Board to order](board-to-order.md), not here. A job stops counting once it has its sheets (a substitute board counts),
ran on rack trim, or its material issue is marked complete. For rolls it is the pounds open jobs
still take off that width, and for a bought-in part what open kits have not used yet.

- **Show**: Stock, on order or required; Required by open jobs; or Every material part.
- Filter by **Kind** and **Part**; tick **Stock sheets only**.
- Columns: **Part**, **Type** (Stock sheets, Rolls, Trim, Custom sheets, Other), **Grade**,
  **Unit**, **Stock**, **Allocated**,
  **Free**, **On order**, **Required**, **Available**, **Minimum**.
- The same figures for board show on [Board inventory](reorder-stock-sheets.md) and in the **Board
  inventory** panel on [Board to order](board-to-order.md).

## Minimum stock list

The re-order list: stocked parts against their minimum and re-order levels. A part is flagged
**Re-order** when it is below its minimum, or at or below its re-order level.

- **Show**: Free + on order below minimum (for board, less what open jobs need, as on
  [Board inventory](reorder-stock-sheets.md)); Physical stock below minimum; Free + on order less
  what orders still need below minimum; or Every part with a minimum.
- Filter by **Kind**, customer, a part number range and style.
- Columns: **Part**, **Kind**, **Customer**, **Unit**, **Minimum**, **Re-order level**,
  **Physical**, **Free**, **On order**, **Required**, **Shortfall**, **Re-order**.
- **On order** is what is on order for stock. Stock on order for a job is that job's: it does not
  count towards the minimum.
- **Required** is open order lines for finished parts, open jobs' sheets for board and pounds for
  rolls, and what open kits need of a bought-in part. "What orders
  still need" is the part of it with no stock held or on order for that order or job, so held
  stock is not taken off twice.

## Finished stock cover

What to make for stock. Each finished item kept in stock, with how fast it is used and how long
the stock lasts, all versions of the item together.

- **Show**: Outside its levels (the start), or Every stocked item. Filter by customer, a part
  number range and style.
- **A week (4)**, **A week (13)** and **A week (52)**: what shipped on BOLs or went into kits, a
  week, over the last 4, 13 and 52 weeks.
- **Available**: free stock plus what is on order for stock (**On order**) and what open stock jobs
  are still to make (**To make**). **Weeks of cover** is how long that lasts at the 13-week usage.
- **Status**: **Below minimum**, **Re-order** (at or under the re-order level) or **Over maximum**.
- **Make**: how many bring it up to its maximum, or without one to its minimum or re-order level.
  **Raise stock job** (`production.edit`) opens a stock job for that many; change it if you like.
- Set the levels on the part: [Set minimum stock](set-minimum-stock.md).

## Customer stock status

Each customer's finished stock against their open order lines. **Balance = stock − ordered**;
below zero the orders need more than is in stock.

- Pick a customer (or every customer); tick **Only parts on order** and **Show each order line**.
- Columns: **Customer**, **Customer name**, **Item**, **Stock**, **Allocated**, **Free**, **In
  production**, **Ordered**, **Balance**, **Next due**; with order lines also **Customer PO**,
  **Order**, **Due**, **Outstanding**.

## Customer stock retention

Customer pallets still held that were booked into stock on or before a date, oldest first: aged
stock to talk to the customer about. A pallet split off another, or part of one moved to the
customer's location, was booked in when the first pallet was.

- **Booked on or before** a date, and a customer.
- Columns: **Customer**, **Part**, **Pallet**, **Location**, **Reference**, **Job**, **Booked**,
  **Age (days)**, **Quantity**, and with costs **Unit cost** and **Value** (**Value held** in
  the summary).
- **Since import** under Booked: the pallet was already here when the stock came over from the old
  system, which gave no date for it. It is at least that old (the age ends in **+**), so it is
  listed first whatever date you ask for. One made on a job RL One knows has the job's date.

## Coming from the old system

Replaces Material Stock List (`PCKp015`), Minimum Stock List (`PCKp042`), Customer Stock Status
(`PCKp052`) and Customer Stock Retention (`PCKp043`).

## Related

- [Stock valuation reports](stock-valuation-reports.md)
- [Set minimum stock](set-minimum-stock.md)
- [Raise a stock job](../production/raise-a-stock-job.md)
