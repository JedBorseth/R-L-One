---
title: Valuation and minimums
summary: Stock value as at any date, with raw material, work in progress and finished goods figures and totals by asset account, stock adjustments by asset account for the period-end journal, and the parts below their minimum.
screens: ["/stock/valuation"]
roles: [purchasing, accounts, manager, admin, production, estimating, sales, shopfloor, readonly]
---

# Valuation and minimums

Stock value as at any date, and the parts below their minimum.

## Where

Inventory → **Inventory**, then the **Valuation and minimums** button. Needs `stock.view`. The valuation shows only with
`costs.view`; everyone else sees the minimums only.

## Stock valuation

1. Pick **As at** (today by default) and, optionally, the **Kind**.
2. **Stock valuation as at …** lists each **Part**, **Kind**, **Description**,
   **Quantity**, **Average cost**, **At no cost**, **Value** and **Asset account**.
3. Above the list are the figures a bank asks for: **Raw material and supplies**, **Finished goods**,
   **Work in progress** and **Inventory with work in progress**.
   Under a figure that is short because parts have no cost, it says how many. **Not costed** means none of
   its stock has a cost yet, so it isn't worth $0.
4. Beside them, the value by **Asset account**, once any is set on
   [Income accounts](../despatch-finance/income-accounts-and-charge-items.md). **None set** is stock
   whose style has no stock account yet.
5. Tick **Only stock at no cost** to list the parts whose stock has no cost and should have one
   ([Stock at no cost](stock-valuation-reports.md#stock-at-no-cost)). The figures above the list are left
   out while it is ticked.

The value is rebuilt from the [stock audit](stock-audit.md) as at the end of that day, at each
pallet's own unit cost (what it was received, booked or adjusted at). Stock counts from the date on
its receipt, BOL, issue or adjustment, not the day it was keyed. A note says when paperwork dated later,
such as a BOL dated next week, has already taken stock off the stock list and is not in the value yet.

**Work in progress** is the material issued to jobs still open at the end of that day, less the share of
each job already made. Labour and overheads aren't in it. It shows only with every **Kind** picked, and
isn't in the list's total: that is what is on pallets.

## Stock adjustments by asset account

What was adjusted between two dates, for the period-end journal. Needs `costs.view`.

1. Set **Adjusted from** and **Adjusted to**. They start at the first of this month to today.
2. Read a row for each **Asset account** and **Cause** (a stock adjustment, a stocktake, warehouse use or
   trim): **Movements**, **Added**, **Taken off** and **Net change**, in Canadian dollars. The net change of
   all of them is below the table.
3. **Download CSV** saves it.

It counts by the date each adjustment is for, at the cost kept with it. **At no cost** counts the
movements of stock with no cost, which add nothing to the figures. **None set** is stock whose style has no
stock account. Receipts, issues to jobs, BOLs and returns aren't in it.

## Below minimum

Parts whose free stock plus what is on order for stock is below their minimum: **Part**, **Kind**,
**Minimum**, **Re-order**, **Physical**, **Free**, **On order** and **Shortfall**.

## Good to know

- For printable versions use the [stock valuation reports](stock-valuation-reports.md) and the
  [Minimum stock list](stock-reports.md).
- How RL values stock at month end is still an open question for the owner; until it is
  decided every valuation uses pallet cost.

## Coming from the old system

The old system valued finished stock at selling price, board cost or total spec cost (`PCKp016`);
RL One uses pallet cost for everything.

## Related

- [Set minimum stock](set-minimum-stock.md)
- [Inventory](stock.md)
