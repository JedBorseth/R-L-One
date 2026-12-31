---
title: Change a job's route
summary: Add a step, change the order of the steps, move a step to another machine, change a step's operation, setup, speed or crew, remove a step, tick a step complete, or plan steps on their suggested days, from the job's page.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
---

# Change a job's route

The route is the list of steps (machines) the job goes through. It comes from the item, and can
be changed on the job while the job is open or running.

## Where

On the job, the **Job status** table. **Add step**, and the **…** menu at the end of each step's
row. Changing the route
needs `production.edit`; ticking a step complete needs `production.book`.

## Give a job with no steps its route

A job with no steps can't be planned, and its job sheet tells the floor nothing. Set them all at
once:

1. On the job press **Set the steps**; or on Planning, under **Jobs with no route**, **Set steps**.
2. Press the machines in the order the work goes through them. When the item or its style has a
   route, use that instead of picking.
3. Leave **Save these steps to the item too** ticked, so the item's next orders have them.
4. To give the item's other jobs with no steps the same ones, tick them too. They start unticked.
5. Save. The steps are planned on their suggested days, with each machine's standard setup, speed
   and crew.

A job that says **Nothing to run: it arrives cut to size** (a layer of a laminated box, bought at its
size) has no steps on purpose, so there is nothing to set.

## Add a step

1. Press **Add step**.
2. **Done by**: "Us, on a machine", or a supplier's process (see [Outwork](outwork.md)).
3. **Machine**: where it runs. A supplier's step needs none.
4. **Position**: First step, Before …, or After … another step.
5. Press **Add to route**.

In the wrong place? Change the order (below); there is no need to remove it and add it again.

## Change the order of the steps

- **Drag** a step's row by the grip (⠿) beside its number, onto the step whose place it should
  take. A line shows where it will land.
- Or step menu → **Move up** or **Move down**, one place at a time. This works with the keyboard
  and on a tablet.

It saves straight away. What goes with it:

- **Planned days**: the steps that changed places share out the days they already had, so the job
  stays in the same days on the plan. Where that leaves a step too early for the one before it, it
  and the steps after it move later. A **locked** day never moves: a step put ahead of it is
  brought forward, and if it can't be, RL One says which day to unlock.
- **Current step**, and which step is last (the one that completes the job), follow the new order.
- **Step numbers**: the step you moved gets a new number; the others usually keep theirs.
- If the **job sheet** is already printed, it still has the old order. Reprint it.

## Move a step to another machine

Step menu → **Change machine** → pick the **New machine** → **Change machine**.

When the new machine does other work than the one the step is on, RL One says so before you save.
It still lets you: the step then takes the new machine's work. Planning's drag and **Move steps**
refuse such a move, and send you here.

## Change a step's operation, setup, speed or crew

1. Step menu → **Edit step**.
2. Change what differs on this job: **Operation** (the operation code), **Setup (min)**,
   **Run speed (/h)** or **Crew**. The machine's standard figures are shown under them.
3. Press **Save step**.

The step stays on its planned day. Its hours on the job, the planning board and the suggested
days follow the new figures. Time booked on the step afterwards is costed with its new crew.

If somebody moves the step to another machine while you have it open, RL One stops you, as the
figures you typed were for the first one: **Start again from** the new machine's figures, or **Use
what I typed on** it. If they changed a figure you changed too, you choose which to keep.

## Remove a step

Step menu → **Remove step** → **Remove step**.

## Tick a step complete

Tick the step's box in the **Done** column (tick it again to take it back). Ticking the last step
goes through [Complete job](complete-a-job.md).

## Plan on suggested days

When steps are not planned and RL One has suggested days, the route offers **Plan on suggested
days**. It plans them all in one go. It warns if the job is behind or would finish after the due
date.

## Good to know

- Only a step with nothing booked and not ticked complete can be edited, change machine or be
  removed. A new step can't go before a step that has bookings.
- **Edit step** is for our own steps, not a supplier's. Its **Operation** list leaves out
  operations a supplier does: use **Send to a supplier** for those.
- Figures typed on a step are that job's only. Moving the step to another machine gives it that
  machine's standard operation, setup, speed and crew again. **Update spec routes and open jobs**
  on [Machines](machines.md) resets the setup, speed and crew (not the operation) of steps not
  yet started.
- A step that is booked, complete, has a timer on it or is out with a supplier stays where it is,
  and nothing can be moved ahead of it.
- A step on a purchase order has no grip, but other steps can be moved past it until the work is
  sent. Two steps on purchase orders stay in the same order.
- On a laminated box, a step of the outer always stays after the inner sleeve's.
- "Someone else changed the steps" means the route was changed while you were looking at it. Check
  it as it is now, then move the step again.
- A step with a running timer can't change machine or operation, be removed or be completed.
- If the job's sheet is too big or small for the machine, RL One says how ("The 29.25" × 46"
  sheet is wider than 28" for ZZM1") and names the machines it fits ("Use another machine?"). You
  can still go ahead.
- "Behind plan" or "After due date" on a step means it is late against its plan or the job's due
  date.
- Changing the job's route does not change the item's route by itself. When they differ, the job
  says so under the steps and offers **Save these steps to the item too**, for its next orders. Jobs already
  raised keep their own steps.

## Coming from the old system

Replaces move, add and delete operations on Job Status (`PCKt024`). There, a step in the wrong
place was deleted and added again; here you move it.

**Edit step** replaces Maintain Works Operation (`PCKt001ejx`). Setup is in minutes, where the old
screen had hours and minutes, and saving a step does not re-plan the job's dates as it did there.

## Related

- [A job's page](job-page.md)
- [Plan the week](plan-the-week.md)
