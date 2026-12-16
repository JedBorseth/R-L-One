---
title: Issue board to a job
summary: Take board off a pallet and give it to a job, record damaged or short sheets, use a substitute, or return board to stock.
screens: ["/production/$woNo"]
roles: [production, shopfloor, manager, admin]
---

# Issue board to a job

Before a machine can book anything, the job's board must be issued to it: taken off its pallet
and given to the job.

## Where

On the job → **Issue material**, or **Issue** on the "Material issued" row of the route. On the
tablet: **Issue board**. Needs `production.book` (Production / Planning, Shop floor, Manager,
Admin).

## Steps

1. The dialog shows what the job needs: "500 sheets needed · 300 issued · 200 to issue".
2. Press one of the pallets offered (board held for the job, then free pallets of its stock
   sheet), or type the **Pallet** number from the pallet tag.
3. **Sheets issued**: how many you took.
4. **Damaged** and **Short**: sheets that were bad or missing (for the record).
5. **Issue date**: today, or the day it really went out.
6. Tick **Substitute board** if you are using board other than the item's.
7. **Notes**: what was damaged or short, or why the board was swapped.
8. Press **Issue**.

## Return board to stock

On the job, under **Material issued**, press **Return** on the issue. Enter **Sheets returned**
(up to what is left of that issue) and press **Return to stock**. They go back onto the same
pallet.

## Good to know

- Sheets needed = quantity ÷ number up. There are no overs.
- Until board is issued, the job page warns, and production and stock can't be booked. The
  tablet won't start a timer.
- A pallet that is not the item's board is refused unless you tick **Substitute board**.
- Damaged and short are on record only: stock comes off by the sheets issued.
- The job is costed with the board actually issued, so a substitute changes its cost.
- Jobs for items with no board (bought-in, labour only) don't need an issue.

## Coming from OrderlineBOX

Replaces Issue Material (`PCKt011`). Substitute board (OrderlineBOX's unused Replace Material)
is now a tick box, and board can be returned.

## Related

- [Book production in the office](book-production.md)
- [A job's page](job-page.md)
