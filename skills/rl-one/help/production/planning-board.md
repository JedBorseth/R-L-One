---
title: The planning board
summary: The week by machine and day; what each card, colour, flag and button on Planning means.
screens: ["/planning", "/schedule"]
roles: [production, manager, admin, readonly]
---

# The planning board

Planning shows each machine's work by day for the week, the steps that have no date yet, and
each machine's crew. New jobs arrive already planned; planners move steps between machines and days here.

## Where

Production → **Planning**. Needs `production.view` to look; `production.edit` (Production /
Planning, Manager, Admin) to move anything. Old links to the machine schedule open it.

## What is on it

- **Running now**: timers going on the tablets.
- Two tabs: **Board**, and **On order**, which lists stock bought that hasn't all come in
  ([Stock on order](stock-on-order.md)).
- Tiles: **Unscheduled**, **Planned this week**, **Utilisation**, **Crew**.
- The board: a row per machine (**Machine and crew**), a column per day. **Behind** on the left
  holds steps from earlier weeks still not done. Days show **Today**, **Catch-up** (Mondays) or
  **Closed**, and a bar of hours planned against hours available. Hours are crew-hours.
- The **Drawer** at the side: **Unscheduled** steps and the week's **Crew**.
- Under the board: **Jobs with no route** (they can't go on the board until they have steps)
  and **Outwork** (work with suppliers, still to order first).

## Tell the floor something

Press **Notice to the floor** (top right) to put a message on the machines' tablets, e.g. "Forklift
is down until 10:00".

1. Type the **Message**.
2. **Send to**: **Every machine** (the default), or press the machines it is for.
3. Press **Send to every machine** (or **Send to JSP**, and so on).

It pops up over the tablet and stays until somebody there presses **Got it**. A machine with
sizes (the Jumbo) is one tablet. Under **Showing on the floor** you see, for each notice, which
tablets closed it, who and when, and which still show it. Press **Withdraw** to take it off
every tablet. After 7 days it stops showing by itself. Sending and withdrawing need
`production.edit`.

## The cards

A card is one step of a job: job number, quantity left, customer. A job that
makes a sample says **Sample 1** before the customer. Its edge is:

- **red** when something is wrong, **blue** once it has started, **amber** when planned.

When a job has more than one step, each card says which one it is and whether it can run now:

- **▶ 1/3 Current step** (solid green): the step to run now.
- **2/3 After step 1, ZZM1** (dashed, greyed card): it waits for that step. You can still move it.
- **2/3 In progress** (blue): started early, while the step before it is still going.
- **1/3 All booked**: everything is booked but the step is not ticked complete.

When a step is ticked complete or all booked (scrap counts), the next one becomes the
current step by itself. Jobs with one step show none of this.

Flags on a card: **Behind** (planned before today), **Overdue** (job past due), **After due**
(planned after the due date), **Before previous op** (planned before the job's step before it),
**Sheet doesn't fit** (the machine can't take the sheet). Hover a card for its details, including
whether its board is in stock. Its menu opens the job, **Lock date** / **Unlock date**, or
**Unschedule**.

## The toolbar

| Control | What it does |
| --- | --- |
| All machines | Show every machine, not just planning machines and those with work |
| Ten days | Show two weeks |
| Hide jobs waiting for stock | Leave jobs still waiting for stock on order off the board; their hours still count ([Stock on order](stock-on-order.md)) |
| Arrears | Steps planned before today, not done ([Reschedule arrears](reschedule-arrears.md)) |
| What if | Try moves without saving ([What if](what-if.md)) |
| Work-to | Print the day's work-to lists ([Work-to list](work-to-list.md)) |
| Daily tasks | Who does what on a day, printed ([Daily tasks](morning-plan.md)) |
| CSV | Download the board |
| ‹ This week › | Move between weeks |

## Good to know

- New jobs arrive planned on their suggested days. The drawer holds steps that still have no
  date, earliest due first.
- A machine that shares a line (a **planning resource**) shows on that machine's row.
- The board updates by itself when someone else plans or books.
- A laminated box can show two current steps: the outer and the inner sleeve are made side by
  side until the step that joins them.
- If step 2 is finished but step 1 was never booked or ticked, step 1 stays the current step.
  Book it or tick it complete on the job page.

## Coming from the old system

Replaces the Works Order Plan (`PCKt020`) and Machine View (`PCKt020x`). Each drop saves one
step, so two planners never overwrite each other. The old system's board showed a job once, at its
next machine; here every step has a card.

## Related

- [Stock on order](stock-on-order.md)
- [Plan the week](plan-the-week.md)
- [Crew the machines](crew-the-week.md)
