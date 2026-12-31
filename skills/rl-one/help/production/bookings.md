---
title: Bookings
summary: Look up production bookings by machine, job and date, and see, print or export a machine's outstanding jobs.
screens: ["/bookings", "/bookings/print"]
roles: [production, shopfloor, manager, admin, readonly]
---

# Bookings

Bookings lists the good, scrap and time booked on jobs. Pick a machine to see the jobs it still
has to run.

## Where

Production → **Bookings**. Needs `production.view`.

## Steps

1. Filter by **Machine** (its code), **Job no.**, **From** and **To**.
2. The table shows: Booked at, Job, Seq, Machine, Op, Good, Scrap, Setup h, Run h, Down h, Operator (with whoever worked it with them),
   Crew, Reason, Notes. A correction says "Corrects #…", and under Operator
   "Corrected by" and who made it.

## A machine's outstanding jobs

Type a machine code in **Machine**. **Outstanding on ZZM1** appears above: steps planned on or
before **Planned through** (today to start), late ones included, not yet fully booked.

Its columns: Planned, Due, Job, Seq, **Step**, Customer, Customer PO, Customer ref, Item, Order qty, Planned qty,
Loaded, Booked, **Bookable** and **Labels**.

- **Step**, on a job of several: **Current step**, or the step it comes after. See
  [The cards](planning-board.md).
- **Bookable**: "Bookable", "Sheet not printed" or "Not loaded" (nothing has reached the step
  yet). It is a guide: RL One does not refuse the booking.
- **Labels** prints pallet labels ahead of production.

### Print or export the list

- **Print** opens the list as a landscape PDF: the machine, the **Planned through** day, how
  many jobs, how many of them are overdue and the hours of all of them, then each step with its
  job, customer and PO, item, quantities, due date and whether it is bookable. A step planned
  before today says **Overdue**. A long list runs onto more pages, headings on each. Press
  **Print** or **Download PDF** on that page.
- **Export CSV** saves the same rows for Excel, with an Overdue column.

Both list everything still to run on that one machine code through that day, however far back
it was planned. Machines that share a planning line are listed separately. The
[work-to list](work-to-list.md) is one day only, so it leaves overdue steps out.

## Good to know

- A job number or machine code that can't be right is named, with no list under it.
- To book, open the job, or use **Batch bookings** (top right).
- To fix a booking, edit it on the job: [Correct a booking](correct-a-booking.md).

## Coming from the old system

Replaces Bookings By Machine / Jobs By Machine (`PCKt036`). Its Print is **Print** on a machine's
outstanding jobs; the CSV is new.

## Related

- [Batch bookings](batch-bookings.md)
- [Book production in the office](book-production.md)
