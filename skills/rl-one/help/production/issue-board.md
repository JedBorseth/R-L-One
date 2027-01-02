---
title: Issue board to a job
summary: Give a job its board from stock (one board or several, by sheets, not by pallet), with each board's number out and % of the sheet used, 5% extra on stock board unless you choose another percent up to 10, record damaged or short sheets, use a substitute, or return board to stock.
screens: ["/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Issue board to a job

Before a machine can book anything, the job's board must be issued to it: taken out of stock
and given to the job. You pick the board and the number of sheets; RL One takes them from the
oldest PO first, or the PO you choose, and records the PO on the issue for recall tracing.

## Where

On the job → **Issue material**, or **Issue** on the "Material issued" row of the route. On the
tablet: **Issue board**, which is also inside the red box that says no board is issued. Needs `production.book` or `stock.edit` (Production / Planning, Shop
floor, Purchasing, Warehouse / Shipping, Manager, Admin).

A job put on stock sheets by a [board decision](../purchasing-stock/decide-where-board-comes-from.md)
can have them issued as the decision is processed, before its docket prints.

## Steps

1. The dialog opens with the job's board as the first line, filled in with the sheets still to
   issue (up to what is in stock). For a job cut from stock sheets, that includes the
   overage: the grey line at the top reads, for example, "400 needed + 5% = 420 sheets". When
   the stock sheets chosen were too few and the job's own board was ordered for the rest, the extra
   is on the stock sheets only: "100 from stock + 5% = 105, and 50 of its own board = 155 sheets".
2. **Extra sheets** (stock board only): press **None**, **5%** or **10%**, or type a percent
   from 0 to 10. 5% (the company's standard) is chosen to start with. None issues exactly the
   sheets the job needs. The sheets on the first line change to match, unless you have typed
   your own.
3. Under **Board for this job · click to add or take off**, click a board to add or remove it:
   the job's board, board held for this job, or board of the job's sheet size. Each shows its
   size in inches (width × length, "30 × 60 in"), its grade, how many blanks come out of one
   sheet and the % of the sheet they use ("2 out · 97.7% used"), and how much is in stock.
4. For any other board in stock, press **Add board** and pick it from the list (search by
   grade or size). The list shows the number out and % used of every board. The sheets filled
   in are what the job still needs of the board you pick.
5. On each line, enter the **Sheets** you took. When the board in stock came on more than one
   PO, a **PO** choice shows under the line: **Oldest PO first** (the default), one PO, or **PO
   unknown**. **Split across another PO** adds a second line of the same board, to take some
   sheets from each. On the tablet, tap the box and type: the number in it is replaced. Tap again
   to change one digit of it.
6. **Damaged** and **Short**: sheets that were bad or missing (for the record).
7. **Issue date**: today, or the day it really went out.
8. **Notes**: what was damaged or short, or why the board was swapped.
9. Press **Issue**. If that brings the job to more than twice the sheets it is to be issued, and more
   than 50 over, RL One asks **Is that right?** first, for example "Job 2041 needs 9 sheets. This makes 912
   issued." **Go back and change it** keeps what you typed; **Yes, save it** issues it.

## A sample's board

A sample is nearly always cut from a sheet already in the building, not from board ordered for
the item, so on a job marked **Sample 1** the dialog chooses its board as
[Board decisions](../purchasing-stock/decide-where-board-comes-from.md) chooses stock sheets:

1. On top, **Sheet the sample needs**: how many off, the item's board (grade and flute), the
   item's sheet and number up, the blank, the blanks and the sheets needed, issued and to issue.
   If the item's board is ordered for its jobs, it says so.
2. Underneath, every stock sheet with free sheets, best use of the sheet first, with the same
   filters as Board decisions: **Grade**, **Flute**, **Liner**, **Item's board only**, **Blank
   fits** (ticked to start with) and **Enough free stock**. Each row shows the sheet, its board
   (and how it differs from the item's), free sheets, blanks up, % used, the sheets the sample
   takes and, if you can see costs, what they cost.
3. Pick a sheet: it becomes the board line below, with the sheets filled in. The item's own stock
   sheet, if it names one with stock, is picked to start with. **Add board** adds another line
   for the picker to fill; board held for the job is still a quick pick.
4. Enter the **Sheets**, then issue as for any job. A sheet that isn't the item's board is a
   substitute, and the sample's job is costed with it.

**Not in stock?** Under the list, **Send for board decision** (Sales / CSR, Order desk, Purchasing,
Manager, Admin) sends the job to purchasing, who order its board. On the tablet it says to ask the
office. If a decision is already open, it says so. A sample whose item has no blank size gets the
usual dialog.

## Return board to stock

**On the tablet**: open the job and press **Return board**. If board was issued more than once, press
the board that is going back. Type **Sheets returned** and press **Return to stock**. The button
shows while the job is open and has board that can go back. Needs `production.book`.

**In the office**: on the job, under **Material issued**, press **Return** on the issue. Enter the
sheets returned (pounds for a roll, the part's own unit for anything else; up to what is left of
that issue) and press **Return to stock**. They go back to the same PO they came from.

## Good to know

- Sheets needed = quantity ÷ number up, rounded up.
- **Number out and % used**: % used is the area of the blanks cut from one sheet over the
  sheet's area, worked out as on Board decisions; the rest is trim. Under each line you also see
  the sheets of that board the whole job takes, extra included. The job's own sheet (and any
  board of that size) uses the number out on the item.
- If a size is missing it says what isn't known, and "Blank doesn't fit this sheet" when none
  fits (no sheets are filled in). If the item says more out than the sizes give, the item's
  number shows and the % used doesn't.
- **A board with a different number out** takes fewer or more sheets than the job's own, and
  that is what is filled in: 1,050 sheets at 1 out is 525 at 2 out. The job still counts the
  sheets issued against its own sheets, so it will then show some still to issue (or over);
  the dialog tells you. Don't issue the rest if the job has what it needs.
- **Stock board** (the item's stock sheet, or stock sheets chosen on a board decision) goes out
  with 5% more sheets, rounded up: 400 needed is 420 to issue. That standard is set on Setup →
  Company (0 to 10); whoever issues the board can choose another for the job. Board bought for the job gets no overage: it is ordered at the sheets
  the job needs, and the supplier's delivery is what there is.
- Issuing in parts adds the overage once: the job is to be issued 420 in all, less what has
  gone out. Issuing up to 420 isn't shown as over; only more than that is.
- If there isn't enough stock for the overage, the first line takes all there is and the
  dialog says how many it is short. Issue the rest later, or add another board.
- The percent you choose is remembered on the job: what is still to issue, over, and "To issue"
  on the job sheet follow it. With None the job needs only its exact sheets. Choose another on a
  later issue to change it. Until someone chooses, the job follows the company's standard.
- 10% is the most extra you can choose, but it isn't a limit on the sheets: you can type more on
  a line, and the job then shows as over.
- The extra sheets are costed to the job's material, like the rest of its board. The cost a
  sheet used for its finished stock doesn't change.
- The job sheet prints the exact sheets needed, with "To issue 420 (+5% at issue)" under it, or "To
  issue 155 (100 from stock + 5% = 105, and 50 of its own board)".
- Board set aside at goods in as
  [not what was ordered](../purchasing-stock/receive-goods.md#board-that-is-not-what-was-ordered)
  isn't offered. The dialog says how many sheets and on which PO; press **Accept board** on the job
  first if they will do.
- RL One takes the sheets from board held for the job first, then free stock, oldest PO first
  (or only the PO chosen). It never takes board held for another job or stock at a customer's
  location. If there isn't enough, it refuses and says how much is available.
- **Material issued** on the job shows the **PO** of each issue. Trim shows a **Trim $0** badge:
  it costs the job nothing ([Trim](../purchasing-stock/trim.md)).
- A line whose board isn't the item's is highlighted and marked **Substitute**: the job is
  costed with the board actually issued.
- Several boards can go in one issue. If an issue fails partway, the lines that went through
  are marked Issued and aren't sent again when you retry.
- Sheets are whole numbers.
- Damaged and short are on record only: stock comes off by the sheets issued.
- Until board is issued, the job page warns, and production and stock can't be booked. The
  tablet won't start a timer.
- Jobs for items with no board (bought-in, labour only) don't need an issue.

## Coming from the old system

Replaces Issue Material (`PCKt011`). Substitute board (the old system's unused Replace Material)
is marked on the line automatically, and board can be returned.

## Related

- [Book production in the office](book-production.md)
- [A job's page](job-page.md)
