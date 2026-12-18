---
title: Reschedule arrears
summary: Move steps that were planned before today and are still not done onto one day.
screens: ["/planning"]
roles: [production, manager, admin]
---

# Reschedule arrears

Arrears are steps planned before today that are still not done. Move them forward in one go.

## Where

Production → **Planning** → **Arrears** (the button shows how many). Needs `production.edit`.

## Steps

1. Press **Arrears**. **Reschedule arrears** lists them: planned day, job, step, machine
   (and on a job of several steps, whether it is the current one), customer, due, and how much is left.
2. Tick the steps to move (or tick every one).
3. **Move to**: today or a later day.
4. Press **Move 6 to 18 Dec** (it counts the steps and names the day). Each goes at the end of that day's run order on its machine's
   working day, with each job's later steps after it.

## Good to know

- Steps in arrears also show in the **Behind** column and with a **Behind** flag.

## Coming from the old system

Replaces Reschedule Works Order Arrears (`PCKt020c`), which re-planned the whole factory.

## Related

- [Plan the week](plan-the-week.md)
