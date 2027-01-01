---
title: Board inventory and re-ordering stock sheets
summary: See each stock sheet size against its minimum, re-order level, usage and weeks of cover, keep a standard order for each size, add sizes, and raise board POs by sheets or MSF with the price, price breaks and a suggested quantity from usage.
screens: ["/stock/board"]
roles: [purchasing, manager, admin, production, estimating, accounts, readonly, shopfloor]
---

# Board inventory and re-ordering stock sheets

Stock sheet sizes RL keeps for any job, by grade, with sheets on hand, on order and needed by open
jobs against each size's minimum. A job cut from a stock sheet that stock can't cover is bought here.

## Where

Inventory → **Board inventory**. With **Due a re-order only** ticked it is also the **Stock
sheets** tab of Purchasing → [To order](to-order.md), with the To order tabs above it. Needs
`stock.view`. Raising POs needs `purchasing.edit` and
`costs.view` (Order desk, Purchasing, Manager, Admin). **New sheet size** and a size's
**Settings** (the gear) need `stock.edit`.

## What it shows

- Tiles: **Sheet sizes**, **Below minimum** (with how many more are short for jobs), **At re-order
  level**, **Sheets on order**.
  [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
  away.
- **Sheet sizes** table: **Grade**, **Test**, **Width × Length (in)**, **On hand**,
  **Set aside** (not what was ordered; shown only when there is some), **Allocated** (held for jobs),
  **On order**, **Required** (by open jobs), **Available**, **Min**, **Re-order**, **Use / week**,
  **Weeks cover**, **Status** (Short for jobs, Below min, Re-order, In stock, No stock), **Standard order**, **Standard value** (with costs) and
  **Standard supplier**. Weeks cover turns amber past the size's
  maximum. On a narrower screen **Allocated** and **Re-order** are left out (they are in each
  ticked size's summary), and so are **Test** (rest the mouse on the grade
  to see it), **Standard value** and **Standard supplier** (rest the mouse on the standard order to
  see them).
- **Standard order**: what is usually ordered of the size, as "500 sh · 13.33 MSF", then its value
  and supplier: the supplier's price, else the last one paid them for the size, else **No price on
  file**. "—" when none is set. The gear at the end of the row
  opens the size's [settings](#re-order-settings-for-a-size), where it is set.
- **Available** = on hand + on order − required. Board to order and the
  [stock lists](stock-reports.md) use the same figure. Required leaves out a job that has its sheets.
- **Short for jobs**: available is below 0, so open jobs need more than is here and coming. The jobs
  are linked beside it. Buy it even when the size has no minimum. A custom size that a job was put on
  is listed too, while it is short.
- A size is **Below min** when available is under its minimum, and due a **Re-order** at or under
  its re-order level. **Due a re-order only** shows all three.
- **Use / week** is sheets issued to jobs (less any returned) a week over the last 13 weeks.
  **Weeks cover** is available ÷ use a week. While RL One has less than a window's history, the
  average is over the history there is.
- Click a heading to sort by it, again for the other way round, and once more for the usual order.
- **Download CSV** and **Print** hold the sizes shown, in the order shown, with every column and
  the flute in one of its own.
- Filters: **Search** (grade or part), **Due a re-order only**, **Include custom sheets** (adds
  board bought for one job, which can't be ticked). Trim is never listed: it is not bought.
- A custom sheet's **Required** is what its jobs need, with **Available** below 0 while some is still
  to buy, the same as on Board to order. It then shows **Short for jobs** with a link to
  [Board to order](board-to-order.md), where it is bought: it is not re-ordered here and doesn't
  count as due a re-order.

## Re-order

1. Tick the sizes to order, or **Tick all N due a re-order**.
2. In the **Re-order** panel each size gets a row with a proposal: its **standard order** (sheets and
   supplier) when it has one that covers the jobs short of it; else the sheets that bring it back up to the higher of its
   minimum and re-order level (a size that isn't due starts at what its usage suggests), from
   the grade's [preferred supplier](../estimating/board-grades.md), else the supplier it was last
   ordered from, else the cheapest.
3. Type the quantity as **Sheets** or as **MSF** (thousand square feet): whichever you type, the
   other follows. MSF = sheets × width × length (in) ÷ 144 ÷ 1,000. MSF rounds up to whole
   sheets, or to whole bundles when the size has **Sheets per bundle**.
4. The price shows under the row: the supplier's **$ / MSF** for that quantity and the
   **$ / sheet**, with the line total under them. It comes from the supplier's own board prices
   for the grade; a supplier with none is priced from the price book linked to it on
   **Setup › Board prices** (the same lists quotes use), and the line says "From price book …".
   With neither, the last price paid that supplier for the grade is filled in, marked **Last
   price paid** with its PO; type another to change it. **No price on file** means it was never
   bought from them either: type the **$ / MSF**, or link the supplier's price book (see
   [Board price books](../estimating/board-price-books.md)).
5. Under each size (the arrow at the start of its row folds this away):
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
     price for the grade or the last one paid is used.
6. Change **Supplier**, sheets or MSF, price per MSF or due date if needed; **Remove** a size
   you don't want. The price and total update as you type, and the notes a moment later.
7. Below the sizes, each supplier's PO shows its lines, **total MSF** and value, and a warning
   when it is under the supplier's board minimum, with the MSF still to go and the set-up /
   small-order premium (when known).
8. Click **Raise board PO** (or **Raise N board POs**): one PO per supplier, to general stock.

## Re-order settings for a size

Click the gear at the end of a size's row, or the settings button on its row under **Re-order**:

- **Minimum** and **Re-order level** (sheets). "From usage" shows the levels its use suggests,
  and **Use these** fills them in: the minimum covers the supplier's lead time plus a week; the
  re-order level covers the lead time plus the weeks to order.
- **Weeks to order**: weeks of usage to order on top of the lead time. Blank takes the
  supplier's (Suppliers › Edit), else 4.
- **Most weeks of cover**: an order past it is flagged. Blank takes the supplier's, else 8.
- **Sheets per bundle**: the suggested quantity, the next break and an MSF typed in round up to
  it. Blank for whole sheets.
- **Standard order**: the **Sheets** (or type the **MSF**) usually ordered, and the
  **Supplier** (**Usual** = the grade's [preferred supplier](../estimating/board-grades.md), else
  the one it was last ordered from, else the cheapest; only suppliers that sell the grade are offered). Its price shows below as you type. Re-ordering the size
  starts from it. Clear the sheets for no standard order.

Click **Save**.

## Add a sheet size

Click **New sheet size**, pick the **Grade**, type **Width (in)** and **Length (in)** (like
`48.5`), and give it a **Minimum stock** and **Re-order level**. Leave **Part no.** blank to
number it from the grade and size (`ECT 32 C-48x96`). See
[Add or edit a stock part](add-or-edit-a-stock-part.md).

## Good to know

- Board on order for a job goes to that job, so it covers what the job requires and adds nothing
  towards the size's minimum.
- **Board to order for jobs** jumps to [Board to order](board-to-order.md).
- The dashboard's "Stock board below min" counts sizes due a re-order.
- A supplier's price breaks count each line's area unless its **Board price breaks count** is
  set to **The whole order's area** (Suppliers › Edit). Then the tier and next break are read
  from the PO's total MSF, and every line on the PO takes the price for that total.
- The lead time is the supplier's **Board lead time**, else the company's purchase lead time
  (Setup › Lead times).
- Staff who may not see costs see usage and cover but no prices, tiers' prices or savings.
- Adding a stock sheet line to a board PO by hand shows the same review, and takes the
  quantity as **Sheets** or **MSF** the same way; a line with no price typed takes the price
  the review shows: see [Raise a purchase order](raise-a-purchase-order.md).
- A grade a price book can't be read from (HEX, chipboard, WRA or other special board) has
  **No price on file** unless the supplier has its own price for it or was paid one before.

## Coming from the old system

Replaces Maintain Stock Board (`PCKm007`, "Stock Board Prices") and Board Stock Orders
(`PCKt005`). The old system stored minimums but proposed nothing; RL One proposes the re-order,
and suggests the quantity, minimum and re-order level from usage.

## Related

- [Roll stock](roll-stock.md): Masonite and chipboard rolls (**Roll stock** at the top of Board
  stock), and [Roll stock to order](roll-stock-to-order.md) for a full truck of rolls
- [Set minimum stock](set-minimum-stock.md)
- [Inventory](stock.md)
- [Minimum stock list](stock-reports.md)
