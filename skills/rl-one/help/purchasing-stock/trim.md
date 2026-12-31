---
title: Trim
summary: Keep usable offcuts as trim at $0, by size, grade and PO; add trim by hand (an opening count, or found on the floor), move a job's leftovers or stock board to trim, set the trim cut-off, and mark rack trim a job used.
screens: ["/stock/trim"]
roles: [purchasing, production, manager, admin, shopfloor]
---

# Trim

Trim is board cut down to a smaller size that is still worth using again: on a later job, for
pallet bases or for shrouding. RL One keeps trim at **$0**, by size (Width × Length in inches),
grade and the PO the sheets were first bought on, so recall tracing still works. Lots too small
to bother counting go on the trim rack and are never counted.

## Where

Inventory → Trim, tracing and audit → **Trim**. Needs `stock.view` to see it.

- **Add trim** and **Move stock board to trim** need `stock.adjust` (Production / Planning,
  Purchasing, Warehouse / Shipping, Manager, Admin).
- **Cut-off** needs `setup.edit` (Manager, Admin).
- A job's leftovers are moved from the [job page](../production/job-page.md) or
  [Reconcile job](../production/reconcile-job.md) (needs `production.book` or `stock.adjust`).

## What the screen shows

- **Trim in stock**: each trim size and grade, one row per PO (**PO unknown** when not known),
  with the sheets, the job they are held for if any, and **In trim since**. **Move rest to
  rack** clears a lot run down to a few sheets (they go on the rack, uncounted). **Used in
  warehouse** takes trim used for pallet bases or shrouding out of stock.
- **Trim history**: every lot, newest first: from a job, from stock board or **Added by hand**,
  the **Board sheets** that came out of stock, the trim, its sheets, the PO, what was **Written
  off**, the reason, when and who did it.

## Add trim, or move it?

- **Add trim** is for sheets RL One does not have anywhere: the trim counted when you start using
  RL One, or a lot found on the floor.
- **Move to trim** is for sheets RL One still has in stock or on a job. It takes them out of
  there. Adding them instead would count them twice.

## Add trim by hand

1. Click **Add trim**.
2. **Grade**, **Width (in)** and **Length (in)** of the sheets, and how many **Sheets**.
3. **PO on the load tag**, or tick **PO unknown**.
4. **Reason** is required: pick **Opening count** or **Found on floor**, or type your own.
5. Under the [cut-off](#the-trim-cut-off), tick **Track it anyway** or leave it on the rack.
6. Click **Add trim**.

The sheets go into trim at $0, on the same trim part as trim moved there. Nothing is taken from a
job or stock board and nothing is written off. Add one lot at a time, one for each size, grade and
PO; a spreadsheet can't be loaded here. For a lot added by mistake, use [Adjust
stock](adjust-stock.md).

## Move stock board to trim

For stock board nobody will use at full size (an excess after a cancelled order, say).

1. Click **Move stock board to trim**.
2. **Stock board**: the board taken out, listed by grade and size (`ECT 32 C · 48 × 96 in`). Type
   a size such as `48 x 96`, or a grade, to find it. **From PO**: **Oldest PO first**, or one PO.
3. **Sheets taken**: full sheets that come out of stock, a whole number.
4. **Grade**, **Width (in)** and **Length (in)** of the trimmed sheets, and **Trimmed sheets**.
   A size bigger than the full sheet, or more trimmed sheets than it can make, is refused.
5. **Reason (written off)** is required: the full sheets' cost is written off.
6. Click **Move to trim**.

## Move a job's leftovers to trim

On the job page, **Board POs and trim** → **Move leftovers to trim**, or while reconciling. It
starts from the grade and size of the sheets the job ran on: change them if the leftovers were cut
down (type in **Grade** to search it), then fill in the sheets and the **Original PO** (or **PO
unknown**). The job keeps the full
board cost: leftovers moved to trim are not a return.

**Cut from (full sheets)** is how many of the job's unused sheets the trim came from; leave it
blank when it is one for one. Those sheets no longer count as with the job, so
[Reconcile job](../production/reconcile-job.md) does not also return them to stock.

## The trim cut-off

**Cut-off** sets what is worth tracking: **Sheets of one size and grade** (50 to start) and,
optionally, the **Smallest width (in)** and **Smallest length (in)** (either way round; blank
checks no size). Moving or adding less, or a smaller sheet, warns that it usually goes on the rack; tick
**Track it anyway** to move it all the same. A change takes effect on the next move or lot added.

## Rack trim

Rack trim is never counted. When a job runs (all or partly) on it, click **Used rack trim** on
the job page and enter the PO from the load tag, or tick **PO unknown**. No stock moves and
nothing is costed; the job counts as having its board, so it can be booked and stops showing as
waiting for board. Mark each PO separately; take a wrong one off with its **×**.

## Good to know

- Planning offers trim of the job's grade first, at $0 ([Decide where board comes
  from](decide-where-board-comes-from.md)). Quotes still price board at full cost.
- Issue trim like any other board ([Issue board](../production/issue-board.md)); it shows a
  **Trim $0** badge on the job.
- A trim part is named `TRIM` with its grade and size, one per grade and size. An older generic
  trim part stays in stock as it was but is never used for new trim.
- [Trace a board PO](trace-a-board-po.md) shows trim with the jobs it went to.

## Coming from the old system

The old system has no trim. See "Trim is reused at $0" in
[docs/departures.md](../../../../docs/departures.md).

## Related

- [Trace a board PO](trace-a-board-po.md)
- [Inventory](stock.md)
- [Reconcile job](../production/reconcile-job.md)
