---
title: Trim
summary: Keep usable offcuts as trim at $0, by size, grade and PO; move a job's leftovers or stock board to trim, set the trim cut-off, and mark rack trim a job used.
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

- **Move stock board to trim** needs `stock.adjust` (Production / Planning, Purchasing, Warehouse /
  Shipping, Manager, Admin).
- **Cut-off** needs `setup.edit` (Manager, Admin).
- A job's leftovers are moved from the [job page](../production/job-page.md) or
  [Reconcile job](../production/reconcile-job.md) (needs `production.book` or `stock.adjust`).

## What the screen shows

- **Trim in stock**: each trim size and grade, one row per PO (**PO unknown** when not known),
  with the sheets, the job they are held for if any, and when they were moved. **Move rest to
  rack** clears a lot run down to a few sheets (they go on the rack, uncounted). **Used in
  warehouse** takes trim used for pallet bases or shrouding out of stock.
- **Moves to trim**: every move, newest first: from a job or from stock board, the **Board
  sheets** that came out of stock, the trim, its sheets, the PO, what was **Written off**, the
  reason and who did it.

## Move stock board to trim

For stock board nobody will use at full size (an excess after a cancelled order, say).

1. Click **Move stock board to trim**.
2. **Stock board**: the board taken out. **From PO**: **Oldest PO first**, or one PO.
3. **Sheets taken**: full sheets that come out of stock, a whole number.
4. **Grade**, **Width (in)** and **Length (in)** of the trimmed sheets, and **Trimmed sheets**.
   A size bigger than the full sheet, or more trimmed sheets than it can make, is refused.
5. **Reason (written off)** is required: the full sheets' cost is written off.
6. Click **Move to trim**.

## Move a job's leftovers to trim

On the job page, **Board POs and trim** → **Move leftovers to trim**, or while reconciling. Fill
in the size, grade, sheets and the **Original PO** (or **PO unknown**). The job keeps the full
board cost: leftovers moved to trim are not a return.

**Cut from (full sheets)** is how many of the job's unused sheets the trim came from; leave it
blank when it is one for one. Those sheets no longer count as with the job, so
[Reconcile job](../production/reconcile-job.md) does not also return them to stock.

## The trim cut-off

**Cut-off** sets what is worth tracking: **Sheets of one size and grade** (50 to start) and,
optionally, the **Smallest width (in)** and **Smallest length (in)** (either way round; blank
checks no size). Moving less, or a smaller sheet, warns that it usually goes on the rack; tick
**Track it anyway** to move it all the same. A change takes effect on the next move.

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
