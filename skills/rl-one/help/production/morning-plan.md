---
title: Daily tasks
summary: The day's sheet of who does what, with jobs to keep on track, temp labour and room to write in; filled in from the last sheet, the crew, each person's usual machine and the run order.
screens: ["/planning/morning"]
roles: [production, manager, admin]
---

# Daily tasks

The daily tasks sheet is the page handed out for a day: who does what, each person's machines
and that machine's jobs in run order. Down the side: jobs to keep on track, temp labour, and
"Don't forget to do" lines left empty for writing on with a pen.

## Where

Production → **Planning** → **Daily tasks**. Looking needs `production.view`; changing it needs
`production.edit`.

## Steps

1. Pick the day with the arrows, the date, or **Tomorrow** (**Monday** on a Friday). It starts
   on today.
2. Check **Who does what**: each **Employee**, their **Machine** (or several, a line each), and
   the **Order / note**: the machine's jobs in run order, a job a line, e.g.
   "FEW8B ZZ Customer PO: 2169632 (job 10234)". On a job of several steps it adds which one it
   is, e.g. "(job 10235, Step 2/3, after step 1, ZZM1)".
3. Change anything:
   - Type over an employee, machine or order. A typed machine brings its run order with it.
   - Drag a machine by its handle onto another line to swap them, run order and all.
   - **+ Machine** gives someone another line; **Add someone** adds a person.
   - **Note** under an order prints small, e.g. "+1 temp" or "Route: Aopac".
   - Remove a line with ×; removing someone's last line takes them off the sheet.
4. On the side:
   - **Keep on track** lists jobs still to do that are behind (planned before the day), planned
     after their due date, or due by the day, soonest due first, e.g.
     "MMP4C ZZ Customer PO: 18939 (due 12/09/26)". Add your own lines or remove any.
   - **Temp labour**: **Add temp labour** for each machine, how many people and a note. The
     total adds up the numbers.
   - **Don't forget to do** starts empty, with ruled lines to write on. Type a line in if you
     like.
5. Press **Print**.

## Good to know

- The sheet saves itself as you change it, one per day, for everyone ("Saved" shows top right).
- A new day's sheet starts from the **last sheet kept** in the two weeks before: the same
  people, so whoever you took off stays off, and the same temp labour. Keep on track is worked
  out again; notes and "Don't forget to do" start empty.
- Each person's machine comes from this week's crew first, then the machines they had on the
  last sheet, then their **usual machine**: the one they booked work on on the most days in the
  last 13 weeks, or were crewed on most in the last 26.
- With no sheet kept before, everyone active is listed. A machine with work and nobody on it
  gets a line with no employee.
- Machines doing the same kind of work share a colour stripe.
- **Start again** throws the day's changes away and fills it in again.
- It never changes the plan or the crew.

## Coming from the old system

New: the old system has nothing like it. It replaces the paper "Daily tasks" sheet.

## Related

- [Crew the machines](crew-the-week.md)
- [Work-to list](work-to-list.md)
- [Reschedule overdue steps](reschedule-overdue-steps.md)
