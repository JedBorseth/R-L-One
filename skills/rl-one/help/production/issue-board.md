---
title: Issue board to a job
summary: Give a job its board from stock (one board or several, by sheets, not by pallet), record damaged or short sheets, use a substitute, or return board to stock.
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
   issue (up to what is in stock).
2. Under **Board for this job · click to add or take off**, click a board to add or remove it:
   the job's board, board held for this job, or board of the job's sheet size. Each shows its
   size in inches (width × length, "30 × 60 in"), its grade and how much is available.
3. For any other board in stock, press **Add board** and pick it from the list (search by
   grade or size).
4. On each line, enter the **Sheets** you took.
5. **Damaged** and **Short**: sheets that were bad or missing (for the record).
6. **Issue date**: today, or the day it really went out.
7. **Notes**: what was damaged or short, or why the board was swapped.
8. Press **Issue**.

## Return board to stock

On the job, under **Material issued**, press **Return** on the issue. Enter the sheets
returned (up to what is left of that issue) and press **Return to stock**. They go back onto
the pallet they came off.

## Good to know

- Sheets needed = quantity ÷ number up. There are no overs.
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
