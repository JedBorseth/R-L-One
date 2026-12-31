---
title: Reconcile a job
summary: Put what a job planned against what really happened (board, number up, sheets, good, scrap, pallets) and, in one step, issue or return board, book a board switch, book scrap and correct the stock count.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
---

# Reconcile a job

The office's last step before **Complete job**. It shows what the job planned, what has been
booked so far, and lets you enter what really happened. Saving makes every move that puts
stock and the job's cost right, all at once: if one can't be made, nothing changes.

Use it when the floor booked on paper, ran a different board, or the count was wrong.

## Where

On the job → **More** → **Reconcile job**. Needs `production.edit` (Order desk, Production /
Planning, Manager, Admin). Not on a cancelled job or a kit job.

## Steps

1. **Board used**: the job's board. Press **Change** if it ran on another board; it is then
   issued as a **Substitute** and the board issued before is returned.
2. **Number up**: out of a sheet of the board used. Left blank, it is the job's own, or what
   the other sheet's size works out; type it if the floor got a different number.
3. **Sheets**: the sheets really used. More than was issued issues the rest; fewer returns the
   unused sheets to stock.
4. **Good boxes**: what really went to stock (made, for a sample job).
5. **Scrap**: scrap on all the job's steps.
6. **Pallets**: the pallets really made up.
7. **Machine hours**: the hours the steps were planned to take against the hours booked, to read
   only. Put an hour right on its booking ([Correct a booking](correct-a-booking.md)). A step with
   no run speed is planned at its setup only, and the row says so.
8. **Unaccounted** works itself out: what the board gives, less good and scrap, with its
   percent.
9. **Trim** (a job that needs board): **Leftovers to trim**, with the trimmed sheets' **Width
   (in)** and **Length (in)** (and **From PO** when the job's board came on more than one),
   moves leftover sheets to trim at $0 instead of returning them: they come off the sheets
   returned and the job keeps their cost. Under the trim cut-off it asks you to tick **Track it
   anyway**. Tick **Ran on rack trim** (with the PO, blank if unknown) when the job used
   uncounted rack trim. See [Trim](../purchasing-stock/trim.md).
10. **On save** lists the moves saving will make. Check them.
11. **Run by**: asked when nothing was booked on the last step yet (booked on paper).
12. **Last-off checked by**: initials; a sample job or a new item also wants a photo.
13. **Reason**: needed when a check warns: unaccounted over the yield tolerance (Setup →
    Company, 5% unless changed), a board switch, good against the order, pallets against the
    item, or the last-off check.
14. **Save reconciliation**.

## Good to know

- Everything it does is on the job's History, with the reason, and the job's
  **Reconciliations** panel keeps each one: planned, before and after.
- The stock count can only come down by what is still in stock from the job. If some of it has
  shipped, saving is refused and nothing changes: take shipped goods back with a customer
  return.
- Good booked on the machine is only ever raised to match the count, never lowered.
- Reconciling again works from the figures as they now stand.
- Saving the actual figures to the item is not part of it: change the item with Edit item.

## Coming from the old system

New: the old system had no planned-against-actual screen. Paper bookings and board switches
were put right move by move.

## Related

- [Book finished goods to stock](book-to-stock.md)
- [Issue board to a job](issue-board.md)
- [Complete, close out or reopen a job](complete-a-job.md)
