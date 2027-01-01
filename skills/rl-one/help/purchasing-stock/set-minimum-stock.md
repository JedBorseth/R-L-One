---
title: Set minimum stock and re-order levels
summary: Give a part or board size a minimum and re-order level, and a finished item a maximum, and see what has dropped below it.
screens: ["/stock/$partId", "/stock/board", "/stock/valuation", "/reports/minimum-stock"]
roles: [purchasing, production, manager, admin]
---

# Set minimum stock and re-order levels

A **minimum** is the stock a part should not drop below; the **re-order level** is when to order
more. Set them for stock sheet sizes, rolls, bought-in items and customers' stocked boxes.

## Where

On the part: **Edit part** (Inventory, a part's page, or Board inventory). Needs `stock.edit`.

## Steps

1. Open the part and click **Edit part**.
2. Type **Minimum stock** and **Re-order level**. A finished item also has **Maximum stock**: the
   most to keep, blank for none. It can't be under the other two.
3. Click **Save part**.

## Where it shows

- **Inventory**: a part is **Below min** when free stock plus what is on order for stock is under its minimum.
  The **Below minimum** panel and tile count them.
- **Board inventory**: a size is **Below min** when available (on hand plus on order, less what open
  jobs need) is under the minimum, and **Re-order** at or under its re-order level. Tick them there
  to [raise the board POs](reorder-stock-sheets.md).
- **Valuation and minimums**: the **Below minimum** list with **Minimum**, **Re-order**,
  **Physical**, **Free**, **On order** and **Shortfall** ([Valuation and minimums](valuation-and-minimums.md)).
- **Finished stock cover** report: finished items below their minimum, due to re-order or over
  their maximum, with weekly usage and weeks of cover ([Stock lists](stock-reports.md)).
- **Minimum stock list** report: the printable re-order list ([Stock lists](stock-reports.md)).

## Good to know

- Board on order for a job does not count towards a board size's minimum.
- Nothing is ordered automatically: for board, Board inventory proposes the order; for other items,
  [raise a PO](raise-a-purchase-order.md). Tape, wrap and other parts of the kind Other go on a
  **Stocked products** PO.

## Related

- [Add or edit a stock part](add-or-edit-a-stock-part.md)
