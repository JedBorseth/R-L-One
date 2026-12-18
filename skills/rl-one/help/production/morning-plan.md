---
title: Morning plan
summary: Print where every operator starts the day, from the week's crew and the day's run order, changed by hand as needed.
screens: ["/planning/morning"]
roles: [production, manager, admin]
---

# Morning plan

The morning plan is a printed sheet saying where everyone starts the day: operator, machine,
and that machine's jobs in run order.

## Where

Production → **Planning** → **Plan morning**. Needs `production.view`.

## Steps

1. Pick the day with the arrows or the date (it starts on today).
2. Check each line: **Operator**, **Machine**, **Order** (the machine's jobs in run order, e.g.
   "1. 10234 · ZZACME"). On a job of several steps it adds which one it is, e.g. "(Step 2/3,
   after step 1, ZZM1)" or "(Step 1/3, current step)".
3. Change anything:
   - Drag a machine onto another operator to swap them.
   - Type over an operator, machine or order.
   - **Add a line**, or remove one.
   - Add **Notes** for the morning.
4. Press **Print**.

## Good to know

- The sheet starts from the week's crew and the day's run order on the board.
- What you change stays on this computer only, one sheet per day. It never changes the plan or
  the crew.
- **Start again from the plan** throws your changes away.
- Operators on no machine this week are listed at the end, with no machine yet.

## Coming from the old system

New: the old system has nothing like it.

## Related

- [Crew the machines](crew-the-week.md)
- [Work-to list](work-to-list.md)
