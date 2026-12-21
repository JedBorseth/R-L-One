---
title: Board stock and re-ordering stock sheets
summary: See each stock sheet size against its minimum, re-order level, usage and weeks of cover, add sizes, and raise board POs with price breaks and a suggested quantity from usage.
screens: ["/stock/board"]
roles: [purchasing, manager, admin, production, estimating, accounts, readonly, shopfloor]
---

# Board stock and re-ordering stock sheets

Stock sheet sizes RL keeps for any job, by grade, with sheets on hand, held for jobs and on
order against each size's minimum.

## Where

Stock → **Board stock**. Needs `stock.view`. Raising POs needs `purchasing.edit` and
`costs.view` (Purchasing / Stores, Manager, Admin). **New sheet size** and a size's
**Settings** need `stock.edit`.

## What it shows

- Tiles: **Sheet sizes**, **Below minimum**, **At re-order level**, **Sheets on order**.
  [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
  away.
- **Sheet sizes** table: **Grade**, **Test**, **Width × Length (in)**, **On hand**,
  **Allocated** (held for jobs), **On order** (for stock), **Required** (by open jobs),
  **Available**, **Min**, **Re-order**, **Use / week**, **Weeks cover**, **Status** (Below
  min, Re-order, In stock). Weeks cover turns amber past the size's maximum.
- **Available** = on hand less held for jobs, plus on order for stock. A size is **Below min**
  when available is under its minimum, and due a **Re-order** at or under its re-order level.
- **Use / week** is sheets issued to jobs (less any returned) a week over the last 13 weeks.
  **Weeks cover** is available ÷ use a week. While RL One has less than a window's history, the
  average is over the history there is.
- Filters: **Search** (grade or part), **Due a re-order only**, **Include custom sheets** (adds
  board bought for one job, which can't be ticked). Trim is never listed: it is not bought.

## Re-order

1. Tick the sizes to order, or **Tick all N due a re-order**.
2. In the **Re-order** panel each size gets a proposal: the sheets that bring it back up to the
   higher of its minimum and re-order level (a size that isn't due starts at what its usage
   suggests), from the supplier it was last ordered from (else the cheapest), at that
   supplier's band price.
3. Under each size:
   - A summary: **On hand**, **Held for jobs**, **On order**, **Use / week** (the 4, 13 and 52
     week averages after it), **Weeks of cover**, **Lead time** with the weeks to order and the
     most to hold, **Last price**, **Price tier** (for example "1 of 3 · $100.00 / MSF") and
     **Last ordered**.
   - The quantities side by side, each a click away: **Use suggested** (enough to cover the
     supplier's lead time plus the weeks to order, less what is available, rounded up to a
     full bundle), **Order to next break** (the sheets that reach the supplier's next cheaper
     price break) and **Use re-order level**. Each shows its MSF and the weeks of cover it
     leaves, for example "Suggested 600 sheets (4.1 MSF, 4 weeks' cover)" beside "Next break at
     5 MSF = 730 sheets (4.9 weeks' cover)". One that goes past the size's maximum weeks of
     cover says so.
   - Notes: how much more reaches the next price break and what it saves ("2.4 MSF more …
     reaches the next price break: saves $8.00 / MSF ($96.00 on this order)"), a warning when
     the order takes the size past its maximum weeks of cover, and when the supplier has no
     price for the grade.
4. Change **Supplier**, sheets, price per MSF or due date if needed; **Remove** a size you
   don't want. The MSF and value update as you type, and the notes a moment later.
5. Below the sizes, each supplier's PO shows its lines, **total MSF** and value, and a warning
   when it is under the supplier's board minimum, with the MSF still to go and the set-up /
   small-order premium (when known).
6. Click **Raise board PO** (or **Raise N board POs**): one PO per supplier, to general stock.

## Re-order settings for a size

Click **Settings** under a ticked size:

- **Minimum** and **Re-order level** (sheets). "From usage" shows the levels its use suggests,
  and **Use these** fills them in: the minimum covers the supplier's lead time plus a week; the
  re-order level covers the lead time plus the weeks to order.
- **Weeks to order**: weeks of usage to order on top of the lead time. Blank takes the
  supplier's (Suppliers › Edit), else 4.
- **Most weeks of cover**: an order past it is flagged. Blank takes the supplier's, else 8.
- **Sheets per bundle**: the suggested quantity and the next break round up to it. Blank for
  whole sheets.

Click **Save**.

## Add a sheet size

Click **New sheet size**, pick the **Grade**, type **Width (in)** and **Length (in)** (like
`48.5`), and give it a **Minimum stock** and **Re-order level**. Leave **Part no.** blank to
number it from the grade and size (`ECT 32 C-48x96`). See
[Add or edit a stock part](add-or-edit-a-stock-part.md).

## Good to know

- Board on order for a job does not count towards a size's minimum: goods in holds it for its job.
- **Board to order for jobs** jumps to [Board to order](board-to-order.md).
- The dashboard's "Stock board below min" counts sizes due a re-order.
- A supplier's price breaks count each line's area unless its **Board price breaks count** is
  set to **The whole order's area** (Suppliers › Edit). Then the tier and next break are read
  from the PO's total MSF, and every line on the PO takes the price for that total.
- The lead time is the supplier's **Board lead time**, else the company's purchase lead time
  (Setup › Lead times).
- Staff who may not see costs see usage and cover but no prices, tiers' prices or savings.
- Adding a stock sheet line to a board PO by hand shows the same review: see
  [Raise a purchase order](raise-a-purchase-order.md).

## Coming from the old system

Replaces Maintain Stock Board (`PCKm007`, "Stock Board Prices") and Board Stock Orders
(`PCKt005`). The old system stored minimums but proposed nothing; RL One proposes the re-order,
and suggests the quantity, minimum and re-order level from usage.

## Related

- [Roll stock](roll-stock.md): Masonite and chipboard rolls (**Roll stock** at the top of Board
  stock), and [Roll stock to order](roll-stock-to-order.md) for a full truck of rolls
- [Set minimum stock](set-minimum-stock.md)
- [Stock](stock.md)
- [Minimum stock list](stock-reports.md)
