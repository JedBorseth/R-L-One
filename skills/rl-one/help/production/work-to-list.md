---
title: Work-to list
summary: Print each machine's jobs for a day in run order, with what is left to make and where the board is.
screens: ["/planning/work-to"]
roles: [production, shopfloor, manager, admin]
---

# Work-to list

The work-to list is a printed sheet per machine for one day: what is overdue on it, then the
day's jobs in run order, what is left to make, and where their board is.

## Where

Production → **Work-to lists** or the **Work-to** button on Planning (today), or the printer icon
on a day's heading on Planning for that day. Needs `production.view`.

## What it shows

One page per machine with work that day or overdue:

- Machine, number of jobs, how many are overdue, hours.
- First, steps planned before today and not done, oldest first, marked **Overdue: planned** and
  the day they were for. A list for a day gone by has only that day's steps.
- Each job in run order: **Job**, **Customer · PO**, **Item · ref**, **To make**, **Hours**,
  **Due**, and **Board · where**.
- Under the job number, on a job of several steps: **Step 1/3, current step** in bold, or
  **Step 2/3, after step 1, ZZM1** in italics when another step has to run first.

- Under the customer, **Sample 1** (its number on the item) on a job that makes a sample.

The page shows the lists as a PDF, a portrait sheet per machine, each counting its own pages.
Press **Print** or **Download PDF**.

## Good to know

- "Nothing to print" means no work is planned for that day (or that machine) and none is overdue.
- The list is one day's work and what is overdue. For everything still to run through a later day,
  print the outstanding jobs from [Bookings](bookings.md). That list is for one machine code: where a
  sheet here carries another machine's steps, print that machine separately.
- The order is the board's run order. Change it on the [planning board](plan-the-week.md).
- The steps are as they stood when you opened the page. The paper does not change when a step is
  finished later in the day.
- The tablet at each machine shows the same list, live: see [Start a job on the
  tablet](floor-start-a-job.md).

## Coming from the old system

Replaces WorkTo on the Works Order Plan, and the work-to list of Shopfloor Data Collection
(`PCKt037`).

## Related

- [Daily tasks](morning-plan.md)
- [The planning board](planning-board.md)
