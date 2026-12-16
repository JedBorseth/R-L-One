---
title: Change a job's route
summary: Add a step, move a step to another machine, remove a step, tick a step complete, or plan steps on their suggested days, from the job's page.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
---

# Change a job's route

The route is the list of steps (machines) the job goes through. It comes from the item, and can
be changed on the job while the job is open or running.

## Where

On the job, the **Route** panel. **Add step**, and the **…** menu on each step. Changing the route
needs `production.edit`; ticking a step complete needs `production.book`.

## Add a step

1. Press **Add step**.
2. **Done by**: "Us, on a machine", or a supplier's process (see [Outwork](outwork.md)).
3. **Machine**: where it runs (for a supplier's step: where it would run in-house).
4. **Position**: First step, Before …, or After … another step.
5. Press **Add to route**.

## Move a step to another machine

Step menu → **Change machine** → pick the **New machine** → **Change machine**.

## Remove a step

Step menu → **Remove step** → **Remove step**.

## Tick a step complete

Press **Complete step** on the step (or **Reopen step** to take it back). Ticking the last step
goes through [Complete job](complete-a-job.md).

## Plan on suggested days

When steps are not planned and RL One has suggested days, the route offers **Plan on suggested
days**. It plans them all in one go. It warns if the job is behind or would finish after the due
date.

## Good to know

- Only a step with nothing booked and not ticked complete can change machine or be removed. A
  new step can't go before a step that has bookings.
- A step with a running timer can't be moved, removed or completed.
- If the job's sheet is too big or small for the machine, RL One says how ("The 29 1/4" × 46"
  sheet is wider than 28" for ZZM1") and names the machines it fits ("Use another machine?"). You
  can still go ahead.
- "Behind plan" or "After due date" on a step means it is late against its plan or the job's due
  date.
- Changing the job's route does not change the item's route. Change the item for its repeats.

## Coming from OrderlineBOX

Replaces move, add and delete operations on Job Status (`PCKt024`).

## Related

- [A job's page](job-page.md)
- [Plan the week](plan-the-week.md)
