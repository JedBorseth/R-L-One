---
title: Using the production reports
summary: What the six production reports are for, and the controls they share, dates, machine, grouping, print and CSV.
screens: ["/reports/production", "/reports/production-efficiency", "/reports/downtime", "/reports/oee", "/reports/waste", "/reports/production-valuation"]
roles: [production, manager, admin, readonly, accounts]
---

# Using the production reports

Six reports read the bookings: what was made, by whom, on which machine, how fast, what was lost
and what it was worth.

## Where

**Reports** in the sidebar. All need `production.view`; Production valuation needs
`costs.view` (Order desk, Quoting, Purchasing, Accounts, Manager, Admin).

| Report | Answers |
| --- | --- |
| [Production report](report-production.md) | What each operator booked, by day, machine and job |
| [Production efficiency](report-production-efficiency.md) | Standard time against time booked; how much of each machine's hours were used |
| [Downtime](report-downtime.md) | Down hours by reason and machine, biggest first |
| [OEE by machine](report-oee.md) | Availability × performance × quality per machine |
| [Waste](report-waste.md) | Scrap by machine and reason, and each machine's scrap % |
| [Production valuation](report-production-valuation.md) | Standard labour and overhead value of what was made |

[Gross profit by job](report-job-profit.md) sits beside them: what completed jobs sold for and cost.
So does [Redo cost](report-redo-cost.md): the material that went into making goods again, by week.

## The controls

- **From** and **To**: the dates. They start at the first of this month to today.
- **Machine**: one machine, or all.
- **Group by** / **By**: how rows are grouped, with subtotals and a total.
- **Download CSV**: the same rows, to open in Excel.
- **Print**: opens a landscape PDF, with the dates and filters under the title.
- Job numbers link to the job.

## Good to know

- A clock that ran past midnight counts on both days, each with its own hours; what it made
  counts on the day it stopped. Clocks stopped before January 2027, and hours typed in, count
  whole on the day they were booked.
- A booking correction counts on the day, under the operator and reason, of the booking it
  corrects. A past week's figures stay right after it is fixed.
- Hand work booked by crew has no hours, so it is left out of efficiency and OEE.
- Areas are in square feet.

## Coming from the old system

The old system printed these to a spool file. RL One shows them on screen, with print and CSV.
Downtime, waste and OEE are new.

## Related

- [Bookings](bookings.md)
