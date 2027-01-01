---
title: Production calendar
summary: Set the working week, holidays, closed days, short days and overtime for the plant or one machine, and the planning buffer.
screens: ["/setup/calendar"]
roles: [production, manager, admin]
---

# Production calendar

The production calendar says how many hours each machine works each day. Planning, suggested
dates and the reports use it.

## Where

Setup → Machines and rates → **Production calendar**. Needs `setup.view` to open; `production.edit`
(Order desk, Production / Planning, Manager, Admin) to change.

## The working week

**Working week** lists the company's hours for each weekday. Press **Change** on a day to set
its **Hours** (working hours less breaks; 0 closes it) and tick **Catch-up day** if it can be
planned by hand but not counted when RL One suggests dates.

Type a machine code in the **Machine** box (under **Days that differ**) to see and change that
machine's own hours on a weekday; blank shows the company's hours. **Use company hours** puts it back.

## A day that differs

1. Press **Set a day**.
2. **For**: The whole plant, or one machine.
3. **Day**, **Hours** (0 closes the day), **Note** (e.g. "Christmas Day").
4. **Kind of day**: Closed, Holiday, Short day, Normal working day, Catch-up or overtime.
5. Press **Save day**.

**Change** or **Remove** a day in **Days that differ**. It lists the plant's days and every
machine's own; type a code in **Machine** for one machine's and the plant's. A machine's day
overrides the plant's.

Above the list, each year says how many days the plant is closed and which ("2027 has 6 closed
days"), so a missing holiday is seen; next year is there from July. Press **Add a closed day** and
choose **The whole plant** for a holiday: every machine without a day of its own takes it. The list
shows a year ahead.

## Many days at once

Press **Set a range**: **For**, **From**, **To** (or **Whole year**), the **Weekdays**, **Kind of
day**, **Hours**, **Note**. Press **Set days**, or **Clear these days** to put them back to the
working week. E.g. a summer shutdown.

## Copy to every machine

Type a machine code in **Machine**, then press **Copy to every machine** (top right): every other active machine gets its weekday
hours and its days from the start date on.

## Suggested dates (planning buffer)

**Buffer (working days before due)**: how many working days before the due date suggested plans
finish. Press **Save buffer**.

## Board needed by (board lead days)

**Board lead (working days before customer due)**: when a job has nothing planned yet and its
order gave no board date, [Board to order](../purchasing-stock/board-to-order.md) and
[Board decisions](../purchasing-stock/decide-where-board-comes-from.md) show its **Board needed
by** as this many of the plant's working days before the customer's due date, marked
"(estimate)". Catch-up days and days the plant is closed (the company's calendar or most machines', not one
machine's) don't count. 3 to start with. Press **Save board lead**. Needs `production.edit`.

## Due dates RL One proposes

The due date filled in on a new order line, a converted quote, a stock job or a PO line is never a day
the whole plant is closed: it moves to the next day it is open (a catch-up day counts as open). A closed day or holiday set
here for the whole plant isn't counted in the sales [lead time](../general/lead-times.md) either, so
set shutdowns as soon as they are known. A day most machines are closed on counts as the plant's, as the
holidays brought over from the old system are; one machine's days don't. A date you type yourself is never
moved, but the order screens say "The plant is closed that day".

## Good to know

- Time off for one person isn't kept here, only days for the plant or a machine.
- The normal week is Tuesday to Friday. Monday is a catch-up day.
- You can't plan work on a closed day.
- Catch-up days count in OEE only when the machine ran.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Maintain Prod Calendar (`WIPm016`) and the resource calendar (`PCKm023`). RL One keeps
one working week and only the days that differ, not every day of the year.

## Related

- [Plan the week](plan-the-week.md)
- [Machines](machines.md)
