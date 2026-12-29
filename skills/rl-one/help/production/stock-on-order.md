---
title: Stock on order on Planning
summary: See what is on order and hasn't come in, which jobs it is for and which are planned too early, and hide jobs waiting for stock from the planning board.
screens: ["/planning"]
roles: [production, purchasing, manager, admin, readonly]
---

# Stock on order on Planning

The **On order** tab on Planning lists board, rolls and bought-in parts on purchase orders that
haven't all come in. Use it to see what the plan is waiting for before you move jobs.

## Where

Production → **Planning** → **On order**. The number on the tab is how many purchase order
lines are still to come. Needs `production.view`. It shows no prices or costs.

## What it shows

One row per purchase order line: PO, its **Line**, supplier, board size (or item), its **Grade**
or description, the **Part no.**, **Ordered**, **Received**, **To come**, **Stock due**, what it
is **For** (the job or order, or **For stock**), the **Customer**, **Job due**, and the job's
**Next step** with its machine and planned day.

The **Plan** column says how the line bears on the plan:

| It says | Meaning |
| --- | --- |
| Runs before its stock (red) | The job needs this stock, and its next step is planned before the stock is due. Also when the stock has no due date, or is late and the step's day has come |
| Waiting for stock | The job needs this stock, and it is due in time (or the step has no day yet) |
| Not held up | The job already has enough stock to run |
| For stock | Not bought for a job |

Rows that run before their stock come first, then the soonest due. Search by job, customer, PO
or board, or filter by **Supplier** or **Plan**.

A line that is part received stays, with what is still to come. It drops off by itself once it
is received in full, or its line or purchase order is closed or cancelled.

## Hide jobs waiting for stock from the board

1. On the **Board** tab, tick **Hide jobs waiting for stock**.
2. Those jobs' cards leave the board, **Behind** and the drawer. A blue line says how many are
   hidden, and each day says how many it leaves out and their hours ("2 hidden · 3.5h").
3. Untick it, or press **Show them**, to bring them back.

It is off until you tick it. It stays on when you reload or change week, and it only changes
what you see: nobody else's board and nothing in the plan.

## Good to know

- **Hidden jobs' hours still count** in each day, machine and tile, so a day that looks empty
  but is full really is full.
- A job that has **started** always shows on the board, even if more of its stock is to come.
- A job is **not** waiting when the stock issued to it or held for it covers what it needs, when
  it is cut from a stock sheet with enough free stock, or when its line has come in within the
  supplier's tolerance (10% unless the supplier has its own).
- A job cut from a stock sheet that is short, with only a **For stock** purchase order coming, is
  not counted as waiting: nothing ties that order to the job.
- Outside work is not listed here. It is in the **Outwork** panel under the board, with items a
  supplier makes whole ([Send work out](outwork.md)). Sundries are left out unless they were
  bought for a job.
- The list shows the first 500 lines and says so when there are more.
- The CSV, work-to lists and morning plan always include every job.

## Coming from the old system

The Works Order Plan (`PCKt020`) has no list like this, and can't leave jobs off the board.

## Related

- [The planning board](planning-board.md)
- [Plan the week](plan-the-week.md)
