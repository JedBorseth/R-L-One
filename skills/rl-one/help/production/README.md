---
title: Production and the shop floor
summary: How a job goes from a sales order to finished stock, who does what, every production screen, and the words used.
screens: ["/production", "/jobs", "/jobs/$woNo"]
roles: [production, shopfloor, manager, admin, readonly]
---

# Production and the shop floor

The Production area is where jobs (works orders) are planned, printed, run, booked and put into
stock. Office staff use it on a PC; operators use the **Shop floor** screen on a tablet at the
machine.

## How a job flows

1. **A job is raised.** Saving a sales order raises one job per line (a kit raises one for the
   kit and one per component; a bought-in line raises none). A job for stock is raised by hand
   with **New stock job**. Jobs are numbered from one series (10001 on). A new job is
   **planned on its suggested days** as it is made: its last step finishes the planning
   buffer before the due date, each earlier step the working day before the next.
2. **Board is sorted out.** Purchasing orders the board or takes it from stock sheets (see the
   Purchasing help). The job's page and the planning board show where its board is.
3. **The job is planned.** A planner drags each step onto a machine and day on **Planning**, sets
   the run order and the week's crew, and prints the daily tasks sheet and work-to lists.
4. **The job sheet is printed.** Printing the docket marks the job "printed" (released to the
   floor).
5. **Board is issued** to the job from stock. Nothing can be booked until it is.
6. **The machines run it.** Operators time setup, run and downtime on the tablet, and book good
   and scrap. The office can book by hand or in a batch instead.
7. **Finished goods are booked to stock** on pallets, and pallet labels printed.
8. **The job completes** when its last step is done. Leftover stock is closed out.

## Who does what

| Who | What | Role |
| --- | --- | --- |
| Planner / production office | Plan, print job sheets, edit jobs, set crews, the calendar, dies and plates, machine setup | Production / Planning |
| Machine operator | Run the tablet: timers, counts, downtime; issue board, book to stock, labels | Shop floor |
| Manager, Admin | Everything above | Manager, Admin |

Shop floor staff see jobs and stock but no prices, costs or customer contact details.

## The pages

- [The Production list](production-list.md): every job, with lists of what to print and what to book to stock.
- [A job's page](job-page.md): route, bookings, board, stock and pallets of one job.
- [Raise a stock job](raise-a-stock-job.md): make an item for stock with no order.
- [Print job sheets](print-job-sheets.md): one docket or a batch.
- [Issue board to a job](issue-board.md), and return it.
- [Book production in the office](book-production.md), [correct a booking](correct-a-booking.md).
- [Book finished goods to stock](book-to-stock.md), and amend or reverse a receipt.
- [Print pallet labels](pallet-labels.md).
- [Reconcile a job](reconcile-job.md): planned against actual before it is completed.
- [Complete, close out or reopen a job](complete-a-job.md).
- [Edit, re-plan or cancel a job](edit-replan-cancel-a-job.md).
- [Put a job on hold](hold-a-job.md), and release it.
- [Change a job's route](change-a-job-route.md): add, move, remove or tick steps.
- [Send work out (outwork)](outwork.md).
- [The planning board](planning-board.md), [stock on order](stock-on-order.md), [plan the week](plan-the-week.md),
  [try a what-if](what-if.md), [move many steps at once](move-steps.md), [crew the machines](crew-the-week.md),
  [catch up overdue steps](reschedule-overdue-steps.md).
- [Daily tasks](morning-plan.md) and [work-to list](work-to-list.md).
- [Production plan](production-plan.md): jobs due, with their board.
- Shop floor tablet: [set up a tablet](floor-tablet.md), [start a job](floor-start-a-job.md),
  [pause or stop](floor-pause-and-stop.md), [record downtime](floor-downtime.md),
  [finish a job at the machine](floor-finish-a-job.md),
  [request sheets and the Forklift screen](forklift.md),
  [report a problem](floor-problems.md) and the Shop floor problems list.
- [Running timers in the office](running-timers.md): stop, correct or discard a forgotten timer.
- [Bookings](bookings.md) and [batch bookings](batch-bookings.md).
- [Dies and printing plates](dies-and-plates.md), [retire a die or plate](retire-a-die-or-plate.md).
- Setup: [machines](machines.md), [die types](die-types.md), [production calendar](production-calendar.md).
- Reports: [how they work](production-reports.md), [production report](report-production.md),
  [efficiency](report-production-efficiency.md), [downtime](report-downtime.md),
  [OEE](report-oee.md), [waste](report-waste.md), [valuation](report-production-valuation.md),
  [gross profit by job](report-job-profit.md), [redo cost](report-redo-cost.md).

## Words

- **Job / works order**: one run of one item for one order line (or for stock). Shown as
  "Job 10234". Old links to `/jobs` open Production.
- **Route / step / operation**: the machines a job goes through, in order (step 10, 20, …).
  Each step is an operation on one machine.
- **Machine**: a work centre that runs steps. A **planning resource** is the machine whose line
  on the planning board carries it (some machines share one line).
- **Setup**: getting the machine ready for a job. **Run**: making the job.
- **Booking**: a record of good, scrap and hours against one step, by one operator (or crew).
- **Good / scrap**: pieces made right / pieces thrown away. **Waste reason**: why it was scrapped.
- **Downtime**: time the machine was down while on a job, with an optional **downtime reason**.
- **Timer**: the clock on the tablet. Stopping it makes a booking.
- **Crew**: the operators on a machine for the week, or the people on a hand-work job.
- **Hand work**: assembly, stripping and labour-only work, booked by crew, not timed.
- **Issue**: giving board from stock to a job (by board and sheets; RL One picks the pallets).
- **Book to stock**: putting finished goods off the job into stock, on pallets.
- **Job sheet / docket**: the printed sheet the floor works from.
- **Die**: a cutting die. **Plate**: a printing plate set. Both are kept in a register.
- **Number up**: how many blanks come off one sheet. Sheets needed = quantity ÷ number up, with
  no overs. Stock board is issued with 5% extra on top (Setup → Company), or
  another percent up to 10 chosen when it is issued. "2 out" is 2 up.
- **Outwork**: a step (or the whole item) a supplier does, on a purchase order.
- **Overdue steps**: steps planned before today that are still not done.
- **Planning buffer**: working days a suggested plan finishes before the due date.
- **Catch-up day**: a day (Mondays) that can be planned by hand but suggested dates skip.
- **OEE**: overall equipment effectiveness = availability × performance × quality.
- **Close out**: clearing leftover stock off a complete job's pallets, to waste or to stock.
