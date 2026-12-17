---
title: Issue board to a job
summary: Give a job its board from stock (one board or several, by sheets, not by pallet), with 5% extra on stock board unless you turn the overage off, record damaged or short sheets, use a substitute, or return board to stock.
screens: ["/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Issue board to a job

Before a machine can book anything, the job's board must be issued to it: taken out of stock
and given to the job. You pick the board and the number of sheets; RL One works out which
pallets they come off.

## Where

On the job → **Issue material**, or **Issue** on the "Material issued" row of the route. On the
tablet: **Issue board**. Needs `production.book` (Production / Planning, Shop floor, Manager,
Admin).

## Steps

1. The dialog opens with the job's board as the first line, filled in with the sheets still to
   issue (up to what is in stock). For a job cut from stock sheets, that includes the
   overage: the grey line at the top reads, for example, "400 needed + 5% = 420 sheets".
2. **Add 5% overage** (stock board only) is ticked. Untick it to issue exactly the sheets the
   job needs; the sheets on the first line change to match, unless you have typed your own.
3. Under **Board for this job · click to add or take off**, click a board to add or remove it:
   the job's board, board held for this job, or board of the job's sheet size. Each shows its
   size in inches (width × length, "30 × 60 in"), its grade and how much is available.
4. For any other board in stock, press **Add board** and pick it from the list (search by
   grade or size).
5. On each line, enter the **Sheets** you took.
6. **Damaged** and **Short**: sheets that were bad or missing (for the record).
7. **Issue date**: today, or the day it really went out.
8. **Notes**: what was damaged or short, or why the board was swapped.
9. Press **Issue**.

## Return board to stock

On the job, under **Material issued**, press **Return** on the issue. Enter the sheets
returned (up to what is left of that issue) and press **Return to stock**. They go back onto
the pallet they came off.

## Good to know

- Sheets needed = quantity ÷ number up, rounded up.
- **Stock board** (the item's stock sheet, or stock sheets chosen on a board decision) goes out
  with 5% more sheets, rounded up: 400 needed is 420 to issue. The percentage is set on Setup →
  Company (0 turns it off). Board bought for the job gets no overage: it is ordered at the sheets
  the job needs, and the supplier's delivery is what there is.
- Issuing in parts adds the overage once: the job is to be issued 420 in all, less what has
  gone out. Issuing up to 420 isn't shown as over; only more than that is.
- If there isn't enough stock for the overage, the first line takes all there is and the
  dialog says how many it is short. Issue the rest later, or add another board.
- Unticking **Add 5% overage** is remembered on the job: it then needs only its exact sheets,
  and isn't shown as short of the overage. Tick it again on a later issue to put it back.
- The extra sheets are costed to the job's material, like the rest of its board. The cost a
  sheet used for its finished stock doesn't change.
- The job sheet prints the exact sheets needed, with "To issue 420 (+5% at issue)" under it.
- RL One takes the sheets off the job's own pallets first, then free pallets, oldest first. It
  never takes board held for another job or stock at a customer's location. If there isn't
  enough, it refuses and says how much is available.
- A line whose board isn't the item's is highlighted and marked **Substitute**: the job is
  costed with the board actually issued.
- Several boards can go in one issue. If an issue fails partway, the lines that went through
  are marked Issued and aren't sent again when you retry.
- Damaged and short are on record only: stock comes off by the sheets issued.
- Until board is issued, the job page warns, and production and stock can't be booked. The
  tablet won't start a timer.
- Jobs for items with no board (bought-in, labour only) don't need an issue.

## Coming from OrderlineBOX

Replaces Issue Material (`PCKt011`). Substitute board (OrderlineBOX's unused Replace Material)
is marked on the line automatically, and board can be returned.

## Related

- [Book production in the office](book-production.md)
- [A job's page](job-page.md)
