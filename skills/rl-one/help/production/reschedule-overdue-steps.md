---
title: Reschedule overdue steps
summary: Move steps that were planned before today and are still not done onto one day.
screens: ["/planning"]
roles: [production, manager, admin]
---

# Reschedule overdue steps

Overdue steps are steps planned before today that are still not done. Move them forward in one go.

## Where

Production → **Planning** → **Overdue steps** (the button shows how many). Needs `production.edit`.

## Steps

1. Press **Overdue steps**. **Reschedule overdue steps** lists them: planned day, job, step, machine
   (and on a job of several steps, whether it is the current one), customer, due, and how much is left.
2. Tick the steps to move (or tick every one).
3. **Move to**: today or a later day.
4. Press **Move 6 to 18 Dec** (it counts the steps and names the day). Each goes at the end of that day's run order on its machine's
   working day, with each job's later steps after it.

**Undo** in the message puts them all back. A step that becomes overdue while the list is open
appears unticked, marked **New**.

## Good to know

- Overdue steps also show in the **Behind** column and with a **Behind** flag.
- A step can be overdue on the plan while its job is still before its due date, and the other way
  round: late jobs are the ones past their due date.

## Coming from the old system

Replaces Reschedule Works Order Arrears (`PCKt020c`), which re-planned the whole factory. The old
system called these arrears; RL One says overdue.

## Related

- [Plan the week](plan-the-week.md)
