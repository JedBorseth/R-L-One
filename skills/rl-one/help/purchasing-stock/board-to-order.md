---
title: Order board for jobs (Board to order)
summary: Check RL One's proposed board PO lines for jobs short of board, change what you need, and raise one board PO per supplier.
screens: ["/board-to-order"]
roles: [purchasing, manager, admin, estimating, accounts]
words: [order board, buy board]
---

# Order board for jobs (Board to order)

Lists every open job on mill board that is short of sheets, with the board PO line RL One
proposes for it. Nothing is ordered until you raise the POs.

## Where

Purchasing → **To order** → **Board** (the [To order](to-order.md) page's first tab). Needs `costs.view` to open (proposals carry prices);
raising POs needs `purchasing.edit` (Order desk, Purchasing, Manager, Admin); **Use stock
board** needs `purchasing.decide`.

## What each line shows

A table with a row per job, which sorts by a click on a heading. The arrow at the start of a row
opens its details: the hints in full and the mill scores tick box, and on a laptop the price and
due date, which a wide screen shows on the row. There is more to a job here than fits on one line,
so its row has two: the order is under the job, the customer's PO under their name and the sheet
size under the board. Columns that don't fit are named under the table, with **Show them**.

- **Job** (linked) with its sales order under it, "Component 2" for an item's second blank, "Inner
  sleeve" for a laminated item's sleeve, **Top-up** when part of the board is already covered.
- **Customer** with their PO under it, and on a wider screen the item and its description.
- The quantity, **Board needed by** and **Customer due**, the grade (**Board**) with its sheet
  size (width × length) under it, and number **Up**. **Board needed by** is the board required date typed on
  the order, else the day of the job's first step not done yet (for a supplier's step, the board lead
  days before its work is due back), else an estimate, marked **est.**: the
  board lead days (Setup → [Production calendar](../production/production-calendar.md), 3 to
  start with) of the plant's working days before the customer's due date. It is the PO's due
  date unless you change it, and Board decisions shows the same date for the same job.
- **Needs**, in sheets, and under it what is already covered: on order, held or issued, and how
  many that leaves short. The sheet is the item's
  **order sheet**: for an item that puts several press sheets on one order sheet, the order
  sheet's size, and quantity ÷ number up ÷ press sheets per order sheet. Its mill scores are
  left off when more than one press sheet sits across it
  ([Die-cut sheet sizes](../estimating/die-cut-sheet-sizes.md)).
- A partition's sheets are counted from its pieces: the row's details show the working ("6
  partitions a sheet (3 rows of 2 long + 4 short). 1,000 ÷ 6 = 167 sheets"), to check with
  whoever cuts it.
- **Hold N free** under **Check**: there are free sheets in stock of exactly the job's grade and size
  left over from another job. They come off **Sheets**, and raising the PO holds them for the job.
  When they cover the job there is nothing to order and the line can't be ticked: click **Hold
  N free** (with `purchasing.edit`) and it leaves the list. Until then another job can take them.
  Stock sheets and trim are not counted here: use **Use stock board**.
- Editable: **Supplier** ("(supplying this job)" is the one the job's last board PO went to, "(item's
  supplier)" the item's, "(preferred supplier)" the grade's
  [preferred supplier](../estimating/board-grades.md)), **Sheets**,
  **$ / MSF** (blank = the supplier's price) and **Due**. The MSF and value update as you type.
  A due date after the day the job is planned to run is marked **Due after the job runs**, with
  that day under the date: ask for an earlier one, or have Planning move the job.
  The price is the supplier's own for the grade, else the one in the
  [price book](../estimating/board-price-books.md) linked to that supplier. With neither, the last price
  paid that supplier for the grade is filled in, marked **Last price paid**, and the details name its PO.
  With none of them, **Value**
  says **No price** until you type one, and the row's details say which is missing: no price book is
  linked to the supplier, or the book doesn't sell the grade. **Board prices** beside it goes to Setup → Board
  prices, where **Linked supplier, for POs** is set.
- Sheets that came for the job but are [not what was ordered](receive-goods.md) don't count: the
  job stays here, and its details say how many came and what they are, until they are accepted.
- **With mill scores (…)**, in the row's details, ticked, when the sheet has the item's mill scores: untick it to
  order plain sheets ([with or without mill scores](order-board-with-or-without-mill-scores.md)).
- **Hints**, never applied by themselves: **Check** names them in a word or two ("Price break",
  "Cheaper supplier", "Under minimum", "Stock sheets fit") and the row's details give them in full: under the supplier's board minimum, a few more sheets
  reaching a cheaper price break, a cheaper supplier (**Switch**), a stock sheet on hand that
  works out cheaper, and the supplier's shipping tolerance. A hint with a quantity has an
  **Order N** button.
- **Use stock** at the end of the row (with `purchasing.decide`; on a laptop, just its boxes picture): cut the job from stock sheets instead of
  ordering it. See below.
- If the job was sent for a [board decision](decide-where-board-comes-from.md), its status shows
  under **Check** with a link: wait for the decision rather than ordering here.

## Use stock board instead

1. On the job's line click **Use stock**.
2. Pick a sheet in the stock board picker. It lists every stock board with free sheets, of any
   grade, with filters for **Grade** (ECT), **Flute**, **Liner**, **Item's board only**,
   **Blank fits** and **Enough free stock**. Each sheet shows how many up, the **% used** (the
   area of the blanks cut from one sheet over the sheet's area; the rest is trim), the sheets
   needed and their cost. A sheet that is not the item's board says how it differs.
3. Check **Sheets to use**, add a **Note for the office** if needed, and click **Use stock
   sheets**.

   When the sheets make fewer than the job needs, an amber line says how many are short. More
   than 10% short, the rest stays on Board to order, for the item's own board; its details say
   how many stock sheets are decided. **Use stock** on it again replaces those sheets.

The job leaves Board to order at once. It is a [board decision](decide-where-board-comes-from.md)
like any other: the office processes it on Board decisions and the job sheet prints the stock
sheet. The chosen sheet is issued to the job as its own board, not as a substitute. Only the
item's first component's line offers it; a second component or inner sleeve stays on the list to
order. Stock sheets promised to another job are not free to this one.

## Steps

1. Optionally narrow to **Jobs due from** / **Jobs due to**.
2. Check each line; change supplier, sheets, price or due date if needed, or take a hint.
3. Tick the lines to order (**Tick all** / **Clear ticks**).
4. Check the totals per supplier, then click **Raise board PO** (or **Raise N board POs**).
5. The new PO numbers show under **Raised:**. Then [send them](send-a-purchase-order.md) or
   [print them together](print-board-orders.md).

## Good to know

- Each PO line prints the board's [linerboard combination](../estimating/linerboard-combination.md)
  under the grade and sheet size: the job item's own, else the grade's. A line ordered with
  mill scores prints them in inches; one ordered plain prints "No mill scores".
- The proposal orders exactly the sheets the job needs (quantity ÷ number up), no waste
  allowance. The supplier is the one the job's last board PO went to (for a top-up), else the grade's
  preferred supplier for that sheet size (set in Setup →
  [Board grades](../estimating/board-grades.md)), else the item's board supplier, else the
  cheapest that sells the grade, compared in Canadian dollars. A supplier's prices and its PO are in its own currency, with the
  Canadian figure beside a US dollar one and a box for each; hints
  give savings in Canadian dollars, and a cheaper supplier is named only when it is still
  cheaper with its small-order premium.
- A [laminated](../estimating/add-an-inner-sleeve.md) job whose sleeve board is a mill grade
  gets its own **Inner sleeve** line: one sheet a box, as tall as the outer's depth score and
  as long as its blank, on the sleeve's grade from the sleeve's supplier, the same sheets the
  job sheet prints. Board of that grade and size covers the sleeve, not the outer. A sleeve on a
  stock sheet is not proposed; a sleeve the item has no scores for shows a problem until the
  scores are set. The sleeve's line is proposed even when the outer is on stock board.
- A job already partly covered is proposed again only once it is short by more than the
  supplier's shipping tolerance.
- A line with a problem (no supplier, no sheet size) can't be ticked; the problem is shown. A
  partition with no pieces on file is one: its sheets can't be worked out, so **Up** shows "—" until
  the item has them ([Complete an item](../estimating/complete-an-old-item.md)).
- A job cut from a [roll](roll-stock.md) is listed like any other, to buy sheets of its grade. Once
  a roll is planned for it or issued to it, on the job, it leaves the list.
- **Jobs with no board on the item** are listed apart, under the jobs to buy for: set the board on
  the item, or order it by hand.
- A job whose order has already shipped, from stock or another job, is not listed: there is nothing
  to buy for it. [Cancel the job](../production/complete-a-job.md) if it isn't wanted for stock.
- Jobs on a stock board size are not proposed here. When stock can't cover them the size is marked
  **Short for jobs** on [Board inventory](reorder-stock-sheets.md), under its **Stock sheets** tab
  here, and bought there.
- Board arriving on these POs is held for its job at goods in.
- Further down: **Bought-in parts for kits** and **Bought-in order lines**
  ([order bought-in and kit parts](order-bought-in-and-kit-parts.md)), and a **Board inventory**
  panel (sheets on hand, set aside, on order, needed and left per grade and size, the same figures as
  [Board inventory](reorder-stock-sheets.md), where **Include custom sheets** adds the sizes bought for
  jobs). Sheets **Set aside** as not what was ordered are
  not in **On hand** or **Available**. Tick **Stock board
  only** to narrow it, **Re-order stock sheets** to go to the sizes due a re-order.
- The order entrant can also tick "Order the board now" on a job line when entering the order,
  which raises the same proposal with the order (see the [sales area](../sales/README.md)).

## Coming from the old system

Replaces the board section of Create Order (`PCKt001eb`) and Board Shortages (`PCKe009`). RL One
proposes and a buyer confirms; there is no company-wide uplift %.

## Related

- [Decide where a job's board comes from](decide-where-board-comes-from.md)
- [Re-order stock sheets](reorder-stock-sheets.md)
- [Stock lists: material stock list](stock-reports.md)
