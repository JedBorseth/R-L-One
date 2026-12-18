---
title: Bookings
summary: Look up production bookings by machine, job and date, and see a machine's outstanding jobs.
screens: ["/bookings"]
roles: [production, shopfloor, manager, admin, readonly]
---

# Bookings

Bookings lists the good, scrap and time booked on jobs. Pick a machine to see the jobs it still
has to run.

## Where

Production → **Bookings**. Needs `production.view`.

## Steps

1. Filter by **Machine** (its code), **Job no.**, **From** and **To**.
2. The table shows: Booked at, Job, Machine, Good, Scrap, Setup h, Run h, Down h, Operator,
   Crew, Reason, Notes. A correction says "Corrects #…".

## A machine's outstanding jobs

Type a machine code in **Machine**. **Outstanding on ZZM1** appears above: steps planned on or
before **Planned through** (today to start), late ones included, not yet fully booked.

Its columns: Planned, Due, Job, Seq, **Step**, Customer, Customer PO, Customer ref, Item, Order qty, Planned qty,
Loaded, Booked, **Bookable** and **Labels**.

- **Step**, on a job of several: **Current step**, or the step it comes after. See
  [The cards](planning-board.md).
- **Bookable**: "Bookable", "Sheet not printed" or "Not loaded" (nothing has reached the step
  yet). A step that is not bookable can't be booked, in the office or on the tablet, until its
  job sheet is printed and good is booked on the step before it.
- **Labels** prints pallet labels ahead of production.

## Good to know

- To book, open the job, or use **Batch bookings** (top right).
- To fix a booking, edit it on the job: [Correct a booking](correct-a-booking.md).

## Coming from the old system

Replaces Bookings By Machine / Jobs By Machine (`PCKt036`).

## Related

- [Batch bookings](batch-bookings.md)
- [Book production in the office](book-production.md)
