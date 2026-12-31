# Problems from the shop floor

Trello card 118 (https://trello.com/c/QNMonjca, agreed by Mike): an operator tells the office
something is wrong without leaving the machine. The office hears about it right away, not at the
end of the shift; the photo stays with the job, which helps with supplier credits for bad board;
and over time the problems show which supplier, die or machine causes the most trouble. The old
system has nothing like it. Help page: `skills/rl-one/help/production/floor-problems.md`.

## Off until it is turned on

`floor_problem_machines` lists the planning lines (by their own machine, the tablet's) whose tablets
show the **Problem** button; a line not listed is off, and its tablet is unchanged. The production
office switches lines on and off on Setup › Machines (`setFloorProblemsOn`, `machines.edit`), beside
the sheet requests, so it can start on one machine. Everything is off after the migration.

## Reporting a problem

On the tablet, the open job's screen has a **Problem** button under the forklift's. The operator:

1. picks the kind: Board, Die, Print plate, Machine, Quality or Job sheet, each with examples;
2. says **Still running** or **Stopped** (one tap, required);
3. adds a photo if it helps: the camera opens (`<input type="file" accept="image/*"
   capture="environment">`), and the photo goes to the job's Documents first, through the
   ordinary upload ([attachments.md](attachments.md); the shop floor may add a file to a job);
4. adds a note if it helps (optional, up to 500 characters), and sends.
5. with **Stopped**, and the job's setup or run on the clock, is asked why the machine is down: the
   reason starts the downtime clock in place of the run's (docs/departures.md, "Shop-floor timers").

Nobody types the job. `reportFloorProblem` (`production.book`, in `SAVES_ONCE`) fills in, as
RL One knows them then:

- the machine (the line, and the step's own machine on a line of several), the job, its item and
  customer, and the operator picked on the tablet;
- for a **board** problem, the supplier and PO of the job's board, when it was bought for the job
  (the PO line received first, else the latest; stock sheets have none);
- for a **die** or **plate** problem, the number the item names, and the tool in the register
  when there is one (`tooling_id`, kept for a history later).

It refuses a report while the line is off, for a step not on the line, and for a photo that is not
on that job. Buttons are sized for gloves, as everywhere on the tablet.

## Who is alerted

Setup › Machines, **Who is alerted**: one row per kind, each set to people (anyone who has signed
in), roles, or both (`setFloorProblemRecipients`, `floor_problem_recipients`). With nobody set,
everyone with the **Admin, Manager or Production** role is alerted, so a problem never goes
unheard. Nobody whose roles can't open jobs is alerted, nor a disabled account. Whoever reported it is told too if they are set for that
kind.

The alert is an ordinary notification of the new kind `problem` ([notifications.md](notifications.md)):
on the bell, and pushed to the devices where the person turned push on. It names the job and
machine, the kind, whether the machine is stopped, the operator, what was filled in, whether there
is a photo, and the note, and opens the problem on Shop floor problems ready to answer. RL One
builds no other channel for it. The names alerted are kept on the problem (`alerted`).

## Sent, Seen, Fixed

A problem is **Sent**, then **Seen** once someone answers, then **Fixed**
(`answerFloorProblem`). Each answer can carry a short reply (up to 200 characters; **OK to run**,
**Stop and wait**, **On my way** and **Run the next job** are one tap), which the tablet shows
with who sent it. Fixed straight from Sent counts as seen at the same moment. A fixed problem
can't be answered again.

Anyone who sees jobs (`production.view`) may answer, so a supervisor holding only Shop floor can.
It is a write on a read permission (`WRITES_ON_READ_PERMISSION`).

The tablet lists each of the job's problems with where it stands ("Seen by ZZ Planner at 10:42
a.m."), and the reply.

## Where the office sees them

- **Shop floor problems** (`/floor-problems`, Production in the sidebar): the open problems,
  stopped machines first and then the longest waiting, with how long each has waited, the kind,
  job, machine, operator, item, board supplier and PO or die or plate, the note and photo, and the
  reply; and a **Fixed** tab for the last 30 days. **Answer** opens the photo, the quick replies,
  Seen and Fixed. Lower-priority columns are left out on a narrow screen.
- **The dashboard**: "Shop floor problems" in Waiting on you, on the Overview, Production, Shop
  floor and Purchasing dashboards (`floorProblemsOpen`), for staff who act on problems:
  `production.edit`, `production.book` or `purchasing.edit` (a queue may name several
  permissions, any one of which shows it: `canSeeQueue`). Read-only staff don't see it.
- **The job's page**: "Problems from the shop floor", with the photos, when it has any. The photo
  is also in the job's Documents.

## Live

All three tables are in the live-changes feed ([live-updates.md](live-updates.md)), so a report
reaches the office list, and an answer the tablet, without a refresh.

## Not built yet

- Alerting a backup person when nobody answers within a set time (15 minutes to start, editable).
- History: past problems on a die, plate, machine and supplier, and counts by kind.
- Problems with no job open (a breakdown between jobs): the button is on a job's screen.
