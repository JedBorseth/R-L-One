---
title: Plan the week
summary: Check and adjust the plan new jobs arrive with, plan steps that have no date, set the run order, lock dates and unschedule.
screens: ["/planning"]
roles: [production, manager, admin]
words: [plan a job, plan jobs, schedule a job]
---

# Plan the week

New jobs arrive already planned on their suggested days. The planner's work is checking that
plan on the planning board, moving steps where a machine is too full, and planning the steps
that still have no date.

## Where

Production → **Planning**. Needs `production.edit` (Order desk, Production / Planning, Manager,
Admin).

## Steps

1. Open the **Drawer** → **Unscheduled**. Search by job, customer or part, or pick a **Machine**.
2. On **Lanes**, drag a card into a machine's lane, where it should go in the list. RL One asks
   **which day**: it suggests the day of the cards you dropped it among and lists the machine's
   next working days with their hours. Pick one and press **Plan on …**. On **Calendar**, drag
   it onto a machine's day. RL One says "Job 10234 planned on ZZM1, 16 Dec".
   The job's later steps planned before that day move after it. RL One lists them, with the day
   each goes to and any that would run after the job is due in red, before you save. **Undo** in
   the message puts them all back.
3. To set the run order, drop a card **onto another card**: it runs before that one (in a lane,
   when you keep that card's day).
4. To move a step to another machine that does the same work, drop it in that machine's lane or
   row.
5. To take a step off the plan, drag it back to the drawer ("Drop here to unschedule"), or use
   the card's menu → **Unschedule**.
6. To change a step's day without dragging, card menu → **Change day…**. When you move a step to
   an earlier day, tick **Bring the job's later steps forward to follow it** to have them follow
   straight on; left unticked they stay where they are. RL One remembers which you chose.
7. To move many steps at once, such as off a machine that is down, press
   [**Move steps**](move-steps.md).
8. To put a rush job at the top of its machine's day, card menu → **Run first**. The tablet shows the
   same order.
9. To stop a planned day moving, card menu → **Lock date**.

## Suggested days

Every job made from an order line, a stock job or a kit is planned as it is made: the last
step finishes the planning buffer (working days) before the due date, and each earlier step
the working day before the next. A job that's already behind is planned from today, one step
after another; if that ends after the due date, the board shows "After due" or "Overdue".
A step added to a planned job goes on its suggested day too.

Some steps still arrive with no date: older jobs, a route built step by step on a job that had
none, jobs from the old-system import, and steps someone unscheduled. They wait in the
drawer, where the card shows "Suggested 12 Dec". Press **Plan** on a card for that job, or
**Plan all suggested** for every one shown.

Changing a job's due date never moves days that are already planned. Production is told when a
job is now planned past its new date: press **More** → **Re-plan dates** on the job and choose
**Back from the due date**.

## Good to know

- **Change day** and **Overdue steps** say before you press when a day is closed and where the job goes
  instead ("closed on Fri 01/01/27: the job goes to Tue 01/05/27"); the button names that day.
- A job planned on a closed day goes on the machine's next working day, and the board and the
  "planned on" message show that day. To run it on the closed day, give the machine hours that
  day in the [production calendar](production-calendar.md).
- A catch-up day (Monday) takes work dropped by hand; suggested days skip it.
- If the sheet doesn't fit the machine, RL One warns and names the machines it fits.
- A step with bookings can't move to another machine.
- Keyboard: Space or Enter picks up a card, arrows move it, Space or Enter drops, Escape cancels.
- Suggested days don't look at other jobs on the machine: check the hours bar.
- Re-planning a whole job, back from its due date or from a start day, is on the job:
  [**Re-plan dates**](edit-replan-cancel-a-job.md).

## Coming from the old system

The old system planned every step on the due date when the job was made, and Update saved the
whole factory at once. In RL One a new job arrives planned back from its due date, each step on
its own day, and each card you move is saved as you drop it.

## Related

- [The planning board](planning-board.md)
- [What if](what-if.md)
- [Production calendar](production-calendar.md)
