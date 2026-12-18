---
title: A job's page
summary: Everything about one job, its route, board, bookings, stock and pallets, and the buttons to work on it.
screens: ["/production/$woNo", "/jobs/$woNo"]
roles: [production, shopfloor, manager, admin, readonly]
---

# A job's page

Each job has one page with everything about it: what it is, where it is on its route, what has
been booked, and what is in stock.

## Where

Production → **Production**, then press a job. Or type the job number in the search menu (⌘K or Ctrl+K) from any screen.

## What is on it

- **Header**: job number, status (Open, In progress, Complete, Cancelled), a board badge
  ("Board to order", "Board due 12 Dec", "Board late", "Board in, not issued", "Board issued"…),
  each board PO for the job (**Board PO 123**, a link to the PO), and the customer and item:
  the customer opens their page and the item number opens the item at the version the job was
  made to. A job that makes a sample is marked **Sample 1** (its number on the item).
- **Notices**: what needs doing before the job can go on, such as board not issued yet. A
  sample's job shows the request's notes, and **See the request** opens Samples.
- **Running now**: any tablet timer on this job.
- **Tabs**: **Details** (below), **Documents** (files attached to the job), **Comments**,
  **History** (every change, who and when) and **Notes** (the job notes). A tab with something in
  it is tinted and shows how many; see [A record's tabs](../general/record-tabs.md).

On **Details**:

- **Facts**: Quantity, Booked to stock (with a bar), Due, Order (or "Stock job" or
  "Sample 1"; once the order line has shipped, **Shipped on BOL 123** links each BOL), Job sheet
  (printed or "To print").
- **Route**: material issued at the top, each step in order, then stock received. Each step
  shows its machine, state (Complete, Running, Planned, Not planned, Outwork), planned day and
  how much is booked. The planned day is a link to that week on the planning board. A lock means the planned day is locked. On a job of several steps, **▶ 2/3
  Current step** marks the one to run now and "3/3 After step 2, ZZM1" the ones that wait.
- **Board needed**: each board the job runs on (the box, a second component, a laminated box's
  inner sleeve) with its sheet size, the sheets the quantity needs (no overs) and their MSF,
  and a total when they are all one grade. These are the job sheet's figures: before the board
  is decided, the sheet ordered for the job, the same MSF Board to order proposes; once it is
  decided onto stock sheets, the stock sheets chosen.
- **Cost so far** (only if you can see costs): material, labour, outwork, and board planned
  against issued.
- **Special requirements**, which stay here because the work depends on them.
- **Outwork**: work suppliers do for this job.
- **Bookings**, **Material issued**, **Stock received**, **Pallets**, and **Leftover stock**
  once the job is closed, and **Reconciliations** once the job has been reconciled.

## The buttons

What you see depends on your permissions and the job's state.

| Button | What it does | Page |
| --- | --- | --- |
| Open spec | Opens the item at the version the job was made to | [An item's page](../estimating/item-page.md) |
| Print job sheet / Reprint job sheet | Opens the docket to print | [Print job sheets](print-job-sheets.md) |
| Mark sheet printed | Records the sheet as printed without printing | [Print job sheets](print-job-sheets.md) |
| Issue material | Board from stock to the job | [Issue board](issue-board.md) |
| Book production | Good, scrap and hours on a step | [Book production](book-production.md) |
| Book to stock (Assemble kits on a kit) | Finished goods into stock | [Book to stock](book-to-stock.md) |
| Edit job, Re-plan dates, Cancel job | Change the job | [Edit, re-plan or cancel](edit-replan-cancel-a-job.md) |
| Reconcile job | Planned against actual, and put stock and cost right | [Reconcile a job](reconcile-job.md) |
| Complete job / Close out / Reopen job | Finish or reopen it | [Complete a job](complete-a-job.md) |
| Add step, step menu, the grip on a step | Change the route, or the order of its steps | [Change a job's route](change-a-job-route.md) |
| Print labels / Print labels ahead | Pallet labels | [Pallet labels](pallet-labels.md) |

## Good to know

- A yellow note says when board has not been issued: production and stock can't be booked yet.
- A note says how many made are waiting to go to stock, with a **Book to stock** button.
- A sample's job has no **Book to stock**: its boxes go to the customer, never into stock, and it
  shows how many are **Made** instead. Booking its last step complete finishes it. See
  [Request a sample](../estimating/request-a-sample.md).
- If the whole item is bought from a supplier, the page says so: there is nothing to plan or
  book, and the job completes when the goods are received.
- Costs show only to staff with `costs.view`.

## Coming from the old system

Replaces the job screen (`PCKt001ej`) and Job Status (`PCKt024`).

## Related

- [The Production list](production-list.md)
- [Change a job's route](change-a-job-route.md)
