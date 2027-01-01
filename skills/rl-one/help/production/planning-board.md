---
title: The planning board
summary: Every machine's jobs as lanes (or the week as a calendar); what each card, colour, flag and button on Planning means.
screens: ["/planning", "/schedule"]
roles: [production, manager, admin, readonly]
---

# The planning board

Planning shows each machine's work, the steps that have no date yet, and each machine's crew.
New jobs arrive already planned; planners move steps between machines and days here.

It has three layouts, switched with **Lanes**, **Calendar** and **Hours** on the toolbar:

- **Lanes** (the default): a column per machine, like a Trello board, with every job planned on
  it in day order, earliest first (from 4 weeks back to about 2 months ahead). A heading
  starts each day, with hours planned against the machine's hours that day. When you drop a card
  in a lane, RL One asks **which day** it goes on.
- **Calendar**: a row per machine and a column per day, one week (or ten days) at a time. The
  board scrolls in its own box, so the day headings and the machines stay in view while you drag.
- **Hours**: the same week in figures, the hours planned on each machine and day beside the hours
  booked ([below](#planned-against-booked-hours)).

## Where

Production → **Planning**. Needs `production.view` to look; `production.edit` (Order desk,
Production / Planning, Manager, Admin) to move anything. Old links to the machine schedule open it.

## What is on it

- Two tabs: **Board**, and **On order**, which lists stock bought that hasn't all come in
  ([Stock on order](stock-on-order.md)).
- One line of figures: **Unscheduled**, **Planned this week**, **Utilisation**, **Crew**. **Planned this
  week** is the whole week from Monday, finished steps counted, and reads the same on **Lanes**,
  **Calendar** and **Hours**.
- Left open overnight, the board moves **Today** on by itself at midnight.
- **Lanes**: each lane shows the machine (and the sizes it carries, e.g. **JSP + JLP JMP**), how
  many jobs and hours are planned, how many are **behind** (planned before today) and waiting in
  the drawer, and the week's crew. A card shows the customer, **PO**, job number, part, the day it
  **runs** and the day it is **due** (red when it's behind or after due), quantity, hours, board grade and
  **Sheet** size, with a red **Rush** on a [rush job](job-page.md#rush-jobs) and **Redo** on one
  that makes goods again for a return or a complaint. Board cut from stock with too few sheets
  left says how many: "Short 716 sheets of stock board"; board on order says the day it is due, in
  red when that is after the card runs. A job waiting on a new die or plates shows it on the card ("Die on order",
  "Plates to order"; see [Tooling to order](../purchasing-stock/tooling-to-order.md)), or on a
  repair ("Die ZZ-101 needs repair"; see
  [Flag a die or plate for repair](die-or-plate-repairs.md)), and one
  whose ink is not in shows "Ink to order: colour" or "Ink on order: colour" (see
  [Ink](../purchasing-stock/ink.md)): don't plan it before the ink is in.
- **Calendar**: a row per machine (**Machine and crew**), a column per day. **Behind** on the left
  holds steps from earlier weeks still not done. Days show **Today**, **Catch-up** (Mondays) or
  **Closed**, and a bar of hours planned against hours available. Hours are crew-hours.
- Steps **finished** stay where they were planned, marked **Done**, after the ones still to do: the
  whole week on the calendar, today's on the lanes. They no longer count in the hours to do.
- The **Drawer** at the side: **Unscheduled** steps and the week's **Crew**. It starts closed when
  nothing is unscheduled, to leave the room to the board: press **Drawer** for the crew.
- Under the board: **Running now**, the timers going on the tablets, when there are any.
- Then **At risk**, when there are any: jobs that **will be late** (their last step is
  planned after the due date) and jobs **already late**, with where each is and by how many days.
  Order lines with no job (bought in, or made and not shipped) are in the same lists.
  Click a job's **due date** to give its order line a new one, with why. **Later than promised** lists order
  lines already given a later date, bought-in and stock lines too: which customers still have to be
  told, the next step and whose job it is.
  **Runs before its goods are in** lists jobs planned before their board is due, or before their
  outside work is back, with the PO, the day it is due and the day the job runs.
  It is the same list Claude gives when asked what needs attention, and is on the dashboard too.
- Then **Machine to choose** (a quoted step was left with no machine when the quote was converted,
  so it is missing from the board: click the job and add the step, or press **Set steps** when it
  has none), **Jobs with no route** (they can't go on the board until they have steps: press **Set
  steps**, see [Give a job with no steps its route](change-a-job-route.md#give-a-job-with-no-steps-its-route);
  a piece bought cut to size has none on purpose and is not listed)
  and **Outwork** (work with suppliers, still to order first).

## No speed set

**No speed set** (amber) on a machine's lane or row, on a card, or in the note above the board means
the step has no run speed, so only its setup counts: the plan looks lighter than it is. Many
machines came over from the old system this way. Press the machine's code to open it in Setup
(Production / Planning, Manager, Admin), type its real speed, setup and crew, and tick **Update spec
routes and open jobs** so steps already planned take them. RL One never guesses a speed. See
[Machines](machines.md).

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
**Board due after it runs** and **Outside work back after it runs** (the PO is expected after the
day the step is planned: chase the supplier or move the step; Production is also told when a PO's
new date causes it), **Sheet doesn't fit** (the machine can't take the sheet). Hover a card for its details, including
whether its board is in stock. Its menu opens the job, **Run first** (puts it at the
top of its machine's day; on a step that is behind, **Run first today**), **Change day…** (asks for
the day, as a drop in a lane does), **Lock date** / **Unlock date**, **Put job on hold…** / **Release job**, or
**Unschedule**. A held job says **On hold** and why, in red, and keeps its place in the plan
([Put a job on hold](hold-a-job.md)).

**On a tablet**, swipe over the cards to scroll. To drag a card, hold your finger on it for a
moment, then move it.

## The toolbar

| Control | What it does |
| --- | --- |
| Lanes / Calendar / Hours | A lane per machine, the week as a calendar, or planned against booked hours |
| All machines | Show every machine, not just planning machines and those with work |
| Ten days | Show two weeks (Calendar) |
| Hide jobs waiting for stock | Leave jobs still waiting for stock on order off the board; their hours still count ([Stock on order](stock-on-order.md)) |
| Ready to run only | Show only steps that could run now: every step before it is done, the job is not on hold, board in stock or issued (or none needed), and no die, plates or ink still to come or to repair. The rest still count in the hours. A job whose CAD isn't marked ready still shows: look for **CAD ready** on its card |
| Move steps | Move many steps at once, such as when a machine breaks down ([Move many steps at once](move-steps.md)) |
| Overdue steps | Steps planned before today, not done ([Reschedule overdue steps](reschedule-overdue-steps.md)) |
| What if | Try moves without saving ([What if](what-if.md)) |
| Work-to | Print the day's work-to lists ([Work-to list](work-to-list.md)) |
| Daily tasks | Who does what on a day, printed ([Daily tasks](morning-plan.md)) |
| CSV | Download the board |
| ‹ This week › | Move between weeks (Calendar) |

## Planned against booked hours

Press **Hours**. Each machine has a row and each day a column, with the hours booked against the
hours planned and how many steps are done, then the week. Planned is the plan as it stands now: a
step moved to Thursday counts on Thursday. Booked is setup and running, on the day it was booked.

## Jobs already shipped

A job whose order has shipped in full, from stock for example, has nothing left to make. It leaves
the plan by itself, and the tablets list it last. If the goods are still wanted for stock, raise a
[stock job](raise-a-stock-job.md) for them. A note on Planning and Production counts these
jobs: press it to [complete several at once](complete-a-job.md#complete-the-jobs-already-shipped).

## Good to know

- **Customer on stop** (red) on a card means nothing ships to them until accounts lift the
  [stop](../sales/put-an-account-on-stop.md): ask before making it.
- The coloured dots before a card's part number are the item's [item flags](../estimating/item-flags.md) (Box, Pad, Die Cut…).
- **CAD ready** on a card means somebody marked the job's CAD as done; the card's menu has **Mark CAD
  ready** and **CAD not ready any more**. It stops nothing ([CAD ready](job-page.md#cad-ready)).
- New jobs arrive planned on their suggested days. The drawer holds steps that still have no
  date, earliest due first.
- A machine that shares a line (a **planning resource**) shows on that machine's row or lane.
  The Jumbo's sizes (JSP, JMP, JLP) are one line, on JSP, and the AOPACK's (AOS, AOM, AOL) one
  line, on AOL: they share one run order, one day's hours and one crew. Change it in Setup →
  Machines ([Machines](machines.md)).
- In a shared lane or row, each card shows the machine it runs on (e.g. **JMP**).
- The board updates by itself when someone else plans or books. If somebody moves a step while you
  have its day open, RL One says where it is now: **Keep what I picked** or **Leave it there**.
- **Open in Planning** on a job's page opens the board with that job **picked out**: a note at
  the top says so, its cards are ringed, and the step's machine and day are shaded and scrolled
  into view. **Back to job 123** returns to the job; **Clear** stops picking it out. See
  [Plan a step's day](job-page.md#plan-a-steps-day).
- A laminated box can show two current steps: the outer and the inner sleeve are made side by
  side until the step that joins them.
- If step 2 is finished but step 1 was never booked or ticked, step 1 stays the current step.
  Book it or tick it complete on the job page.

## Coming from the old system

Replaces the Works Order Plan (`PCKt020`) and Machine View (`PCKt020x`). The lanes are new: the
old system only had the calendar. Each drop saves one
step, so two planners never overwrite each other. The old system's board showed a job once, at its
next machine; here every step has a card.

## Related

- [Stock on order](stock-on-order.md)
- [Plan the week](plan-the-week.md)
- [Move many steps at once](move-steps.md)
- [Put a job on hold](hold-a-job.md)
- [Crew the machines](crew-the-week.md)
