---
title: Daily tasks
summary: The day's sheet of who does what, staff and temps, with each line's jobs (job, item, due, routing, qty), jobs due soon to drag in, jobs to keep on track and room to write in.
screens: ["/planning/morning"]
roles: [production, manager, admin]
---

# Daily tasks

The daily tasks sheet is the page handed out for a day: who does what, each person's machines
and that machine's jobs in run order. Beside it on screen, **Due soon** lists open jobs not on
the day yet, to drag onto someone. Under it: jobs to keep on track, and "Don't forget to do"
lines left empty for writing on with a pen.

## Where

Production → **Daily tasks**, or the **Daily tasks** button on Planning. Looking needs `production.view`; changing it needs
`production.edit`.

## Steps

1. Pick the day with the arrows, the date, or **Tomorrow** (**Monday** on a Friday). It starts
   on today.
2. Check **Who does what**, a row for each machine someone runs: **Employee**, **Machine**, the
   machine's jobs in run order, and a **Note**. Each job shows on one line as **Job** number,
   **Item**, **Due** date (red when it is before the day), **Routing** (its machines in order,
   this line's machine in bold) and **Qty**, with a box to tick in print.
3. Change anything:
   - Type over an employee or machine. A typed machine brings its run order with it.
   - Drag a machine by its handle onto another line to swap them, run order and all.
   - **+** at the end of a name (point at the name to see it) gives that person another machine; **Add someone** adds a person.
   - **Add temp** adds a temp as a row of their own, "Temp 1", "Temp 2" and so on, marked
     **Temp**. Give them a machine and jobs like anyone else, and type their name over
     "Temp 1" once you know it.
   - The pencil at the end of a row types the order instead of following the run order
     (the jobs become text you can change). The ↺ beside typed text goes back to the run order.
   - **Note** prints small, e.g. "+1 temp" or "start after lunch".
   - Remove a line with ×; removing someone's last line takes them off the sheet.
4. Put jobs due soon on the plan from **Due soon**, beside the sheet:
   - It lists open jobs not on the day yet, soonest due first, overdue ones first and in red:
     job number, item, due date, routing and qty.
   - **7 days**, **14 days** or **30 days** sets how far past the sheet's day it looks. Type in
     the box to find a job by number, item or machine.
   - Drag a job by its handle onto someone's row, or press **+** on it and pick the person and
     machine. It joins that line after the run order and leaves Due soon. × on the job takes it
     off again.
5. Under the sheet:
   - **Keep on track** lists jobs still to do that are behind (planned before the day), planned
     after their due date, or due by the day, soonest due first, e.g.
     "Job 10234 · MMP4C · due 12/09/26 · JLP GL1 · qty 2,000". Add your own lines or remove any.
   - **Don't forget to do** starts empty, with ruled lines to write on. Type a line in if you
     like.
6. Press **Print**. The sheet is saved, then shown as a PDF to **Print** or **Download PDF**:
   always one Letter page, set smaller when the day is long. Due soon is not printed.

## Good to know

- The sheet saves itself as you change it, one per day, for everyone ("Saved" shows top right).
- A new day's sheet starts from the **last sheet kept** in the two weeks before: the same
  people and temps, so whoever you took off stays off. Keep on track is worked out again;
  notes, jobs put on lines from Due soon and "Don't forget to do" start empty.
- Each person's machine comes from this week's crew first, then the machines they had on the
  last sheet, then their **usual machine**: the one they booked work on on the most days in the
  last 13 weeks, or were crewed on most in the last 26.
- With no sheet kept before, everyone active is listed. A machine with work and nobody on it
  gets a line with no employee.
- Temp labour typed as a count on a machine on an older sheet shows as that many temp rows.
- Machines doing the same kind of work share a colour stripe.
- Another planner's changes show on your screen by themselves. If you both change it at once, the
  second save is refused and says who changed it: **Show theirs** drops your last change, **Keep
  mine** puts your sheet in its place.
- **Start again** asks, then throws the day's changes away, whoever made them, and fills it in
  again.
- Without `production.edit` the sheet can be read and printed, not changed.
- It never changes the plan or the crew: putting a job on a line does not plan it on a machine
  or day. Use the planning board for that.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

New: the old system has nothing like it. It replaces the paper "Daily tasks" sheet.

## Related

- [Crew the machines](crew-the-week.md)
- [Work-to list](work-to-list.md)
- [Reschedule overdue steps](reschedule-overdue-steps.md)
