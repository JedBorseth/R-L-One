---
title: Production efficiency
summary: Standard setup and run time from each job's route against the time booked, and how much of each machine's working hours were used.
screens: ["/reports/production-efficiency"]
roles: [production, manager, admin, readonly]
---

# Production efficiency

Compares the time each job should have taken (from its route) with the time booked, and shows
how much of each machine's working hours were used.

## Where

Reports → Production reports → **Production efficiency**. Needs `production.view`.

## Steps

1. Set **From**, **To**, **Machine** and **Cost centre**.
2. **By**: Machine (the default) or Operator.
3. Each machine's heading shows its hours available and the share used, e.g. "ZZM1 · 168.00 h
   available · 72% used".

## The columns

Machine, Date, Hrs avail, Operator, Job, Operation, Std setup, Act setup, Std run, Act run,
Down, Efficiency %.

**Efficiency %** = standard time ÷ time booked (setup and run). Over 100% means faster than
standard. A total compares each job's standard time with that same job's hours: a job counted with
no time booked is left out of the percentage, so it doesn't lift the other jobs'. A job with time
and nothing counted stays in: that is time lost.

## Good to know

- A step with no run speed shows a dash, not 0%: there is no standard time to measure it against.
  Those lines are left out of the totals, and a note above the report, on the print and in the CSV
  names the machines. Set
  their speed in Setup → [Machines](machines.md).
- An operation's standard setup counts once, on its first booking (one taken back in full by a
  correction is passed over).
- Hours available come from the [production calendar](production-calendar.md).
- Hand work booked by crew has no hours, so it is left out.
- **Efficiency** on the [dashboard](../general/dashboard-panels.md#morning-numbers) is this report's total
  for the last seven days.

## Coming from the old system

Replaces Production Efficiency (`WIPp028`).

## Related

- [Using the production reports](production-reports.md)
- [OEE by machine](report-oee.md)
