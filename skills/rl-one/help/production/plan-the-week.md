---
title: Plan the week
summary: Put unplanned jobs onto machines and days, set the run order, accept suggested days, lock dates and unschedule.
screens: ["/planning"]
roles: [production, manager, admin]
---

# Plan the week

New jobs arrive unplanned. Plan each step onto a machine and a day on the planning board.

## Where

Production → **Planning**. Needs `production.edit` (Production / Planning, Manager, Admin).

## Steps

1. Open the **Drawer** → **Unscheduled**. Search by job, customer or part, or pick a **Machine**.
2. Drag a card onto a machine's day. RL One says "Job 10234 planned on ZZM1, 16 Dec". The job's
   later steps are pushed after it.
3. To set the run order, drop a card **onto another card**: it runs before that one.
4. To move a step to another machine that does the same work, drop it on that machine's row.
5. To take a step off the plan, drag it back to the drawer ("Drop here to unschedule"), or use
   the card's menu → **Unschedule**.
6. To stop a planned day moving, card menu → **Lock date**.

## Suggested days

RL One suggests a day for each unplanned step, working back from the due date less the
planning buffer. The drawer card shows "Suggested 12 Dec". Press **Plan** on a card for that
job, or **Plan all suggested** for every one shown. Nothing is planned until you do.

## Good to know

- You can't plan on a closed day. Give the machine hours that day in the
  [production calendar](production-calendar.md).
- A catch-up day (Monday) takes work dropped by hand; suggested days skip it.
- If the sheet doesn't fit the machine, RL One warns and names the machines it fits.
- A step with bookings can't move to another machine.
- Keyboard: Space or Enter picks up a card, arrows move it, Space or Enter drops, Escape cancels.
- Suggested days don't look at other jobs on the machine: check the hours bar.
- Re-planning a whole job from a start day is on the job: **Re-plan dates**.

## Coming from OrderlineBOX

OrderlineBOX planned every step on the due date when the job was made, and Update saved the
whole factory at once. RL One leaves jobs unplanned, suggests days, and saves each drop.

## Related

- [The planning board](planning-board.md)
- [What if](what-if.md)
- [Production calendar](production-calendar.md)
