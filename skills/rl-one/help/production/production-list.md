---
title: The Production list
summary: Find any job, and see what is late, what still needs its job sheet printed and what is waiting to be booked to stock.
screens: ["/production"]
roles: [production, shopfloor, manager, admin, readonly]
---

# The Production list

Production lists every job on the shop floor. Use it to find a job, to see what is late, and to
work through the job sheets to print and the stock to book.

## Where

Production → **Production**. Needs `production.view`.

## What is on it

- Tiles across the top: **In progress** (jobs with work booked), **Open** (not started yet),
  **Due this week**, **Late**, **To book to stock** and **Job sheets to print**. Press one to
  show those jobs. [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list)
  folds them away; the **Show** list still reaches the same jobs.
- A search box: type a job number, order, customer PO, customer, or part.
- A **Show** list: Outstanding (the default, earliest due first), Job sheets to print, To book to
  stock, Late, Open, In progress, Complete, Cancelled, All jobs.
- A **Current machine** list: only the jobs now on one machine, or **Outwork** for jobs at a
  supplier.
- **Rep** (one rep's customers, or **My customers**) and **Starred only**
  ([Follow orders to delivery](../sales/follow-orders.md)).
- A **star** at the start of each row, to follow the job's order; on a stock job, the job itself.
- The table, one line a job: job, customer, the customer's PO, order ("For stock" or **Sample 1**
  when there is none), item, description, customer ref, quantity, due and how long until then,
  status, what it is **waiting for** ("Board to order", "Board due 12 Dec", "Board late", a die or
  plates, ink), current machine, how much
  is booked **to stock** and still **to book**, and whether the job sheet is printed. Press a
  column heading to sort the jobs shown by it.
- Buttons: **Production plan**, **Planning board**, and **New stock job** (if you can raise jobs).

Press a row to open the job.

## Steps: print the outstanding job sheets

1. Show **Job sheets to print**.
2. Tick the jobs to print (up to 50 at a time).
3. Press **Print picked**. They print one page each. See [Print job sheets](print-job-sheets.md).

## Steps: clear the stock waiting

1. Show **To book to stock**: jobs with goods made but not in stock, and finished jobs with
   nothing in stock.
2. Open each one and press **Book to stock**. See [Book finished goods to stock](book-to-stock.md).

## Good to know

- The coloured dots after a job's item are its [item flags](../estimating/item-flags.md) (Box, Pad, Die Cut…); hover over one for its name.
- A job stays on the list until it is complete or cancelled. A job whose order has shipped in
  full but is still open, because the order shipped from boxes already in stock for example, says
  **Order shipped** after its status (**Order closed short** when the rest will never ship), here and on its item's **Jobs**, and its job sheet is not
  marked to print. There is nothing to make and it is off the plan already: complete it so it leaves Production. A note
  above the list completes [several at once](complete-a-job.md#complete-the-jobs-already-shipped).

- **Current machine** is where the job is now: the machine of its first step not done. A job not
  started yet shows its first machine; a supplier's step shows **Outwork**; a job with every step
  done shows a dash. A step booked in full counts as done before it is ticked, so the job shows
  the next machine as soon as that one can run.
- A sample's job says **Not for stock** and never shows under **To book to stock**.

## Coming from the old system

Replaces Job Status (`PCKt024`) as the place to find a job. Jobs are numbered 10001 on, not
order number × 100 + line; jobs brought over keep their old numbers.

## Related

- [Follow orders to delivery](../sales/follow-orders.md)
- [A job's page](job-page.md)
- [Raise a stock job](raise-a-stock-job.md)
