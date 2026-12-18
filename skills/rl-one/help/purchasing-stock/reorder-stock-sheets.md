---
title: Board stock and re-ordering stock sheets
summary: See each stock sheet size against its minimum and re-order level, add sizes, and raise board POs to bring them back up.
screens: ["/stock/board"]
roles: [purchasing, manager, admin, production, estimating, accounts, readonly, shopfloor]
---

# Board stock and re-ordering stock sheets

Stock sheet sizes RL keeps for any job, by grade, with sheets on hand, held for jobs and on
order against each size's minimum.

## Where

Stock → **Board stock**. Needs `stock.view`. Raising POs needs `purchasing.edit` and
`costs.view` (Purchasing / Stores, Manager, Admin). **New sheet size** needs `stock.edit`.

## What it shows

- Tiles: **Sheet sizes**, **Below minimum**, **At re-order level**, **Sheets on order**.
  [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
  away.
- **Sheet sizes** table: **Grade**, **Test**, **Width × Length (in)**, **On hand**,
  **Allocated** (held for jobs), **On order** (for stock), **Required** (by open jobs),
  **Available**, **Min**, **Re-order**, **Status** (Below min, Re-order, In stock).
- **Available** = on hand less held for jobs, plus on order for stock. A size is **Below min**
  when available is under its minimum, and due a **Re-order** at or under its re-order level.
- Filters: **Search** (grade or part), **Due a re-order only**, **Include custom sheets** (adds
  board bought for one job, which can't be ticked). Trim is never listed: it is not bought.

## Re-order

1. Tick the sizes to order, or **Tick all N due a re-order**.
2. In the **Re-order** panel each size gets a proposal: the sheets that bring it back up to the
   higher of its minimum and re-order level, from the supplier it was last ordered from (else
   the cheapest), at that supplier's band price.
3. Change **Supplier**, sheets, price per MSF or due date if needed; **Remove** a size you
   don't want.
4. Click **Raise board PO** (or **Raise N board POs**): one PO per supplier, to general stock.

## Add a sheet size

Click **New sheet size**, pick the **Grade**, type **Width (in)** and **Length (in)** (like
`48.5`), and give it a **Minimum stock** and **Re-order level**. Leave **Part no.** blank to
number it from the grade and size (`ECT 32 C-48x96`). See
[Add or edit a stock part](add-or-edit-a-stock-part.md).

## Good to know

- Board on order for a job does not count towards a size's minimum: goods in holds it for its job.
- **Board to order for jobs** jumps to [Board to order](board-to-order.md).
- The dashboard's "Stock board below min" counts sizes due a re-order.

## Coming from the old system

Replaces Maintain Stock Board (`PCKm007`, "Stock Board Prices") and Board Stock Orders
(`PCKt005`). The old system stored minimums but proposed nothing; RL One proposes the re-order.

## Related

- [Set minimum stock](set-minimum-stock.md)
- [Stock](stock.md)
- [Minimum stock list](stock-reports.md)
