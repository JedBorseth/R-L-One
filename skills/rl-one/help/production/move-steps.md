---
title: Move many steps at once
summary: Move all of a machine's planned steps, or the ones you tick, to another machine or day, such as when a machine breaks down.
screens: ["/planning"]
roles: [production, manager, admin]
---

# Move many steps at once

For a breakdown, or to make room: move a machine's steps to another machine, another day, or both,
in one go.

## Where

Production → **Planning** → **Move steps**. Needs `production.edit` (Order desk, Production /
Planning, Manager, Admin). Save or discard a [What if](what-if.md) first.

## Steps

1. Press **Move steps**.
2. **On machine**: the machine that is down. A machine with sizes (the Jumbo) is one line.
3. **Planned from**: the first day to move. Every step still to do from that day on (up to 91 days)
   is listed and ticked.
4. **Move to machine**: where they go, or **Leave on its machine** to change only the day.
5. **Day**: **Keep each step's day**, **All on one day** (pick it), or **Later by working days**
   (how many of the machine's working days).
6. Untick the steps that stay. **Goes to** says where each one lands.
7. Press **Move 12 steps**.

All of them move or none do. If somebody else moved one meanwhile, RL One says which and saves
nothing.

## Good to know

- A step that can't go on the new machine can't be ticked, and says why: the machine does other
  work and isn't a kept [alternate](machines.md), or the step has bookings already. To run it there
  anyway, open the job and press [**Change machine**](change-a-job-route.md#move-a-step-to-another-machine)
  on the step.
- A step whose date is locked starts unticked. Tick it to move it anyway.
- Moved steps keep their order and go after what is already planned that day. The jobs' later
  steps are pushed back if they have to be: the form lists them before you move anything, the ones
  that would run after their job is due in red.
- **Sheet doesn't fit** is a warning: the step still moves.
- A step that changes machine takes the new machine's speed, setup and crew.
- Steps from days already gone are in **Overdue steps**
  ([Reschedule overdue steps](reschedule-overdue-steps.md)), or set **Planned from** to an earlier day.

## Coming from the old system

The old system moved jobs one at a time on the Works Order Plan (`PCKt020`).

## Related

- [The planning board](planning-board.md)
- [Plan the week](plan-the-week.md)
