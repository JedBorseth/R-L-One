---
title: Downtime report
summary: Down hours booked against jobs, by reason and by machine, biggest first, with what they cost.
screens: ["/reports/downtime"]
roles: [production, manager, admin, readonly]
---

# Downtime report

Where the machines lost time: down hours by reason and by machine, biggest first.

## Where

Reports → Production reports → **Downtime**. Needs `production.view`.

## Steps

1. Set **From**, **To** and **Machine**.
2. Read the two charts: **By reason** and **By machine**.
3. **By**: Reason (the default) or Machine, to group the bookings underneath.

## The columns

Date, Machine, Reason, Operator, Job, Customer PO, Item, Stops, Down h, and Cost (for staff who
see costs).

## Good to know

- "No reason given" collects downtime booked without a reason. Ask operators to pick one.
- Cost is the down hours at the machine's standard rates: the operation's crew at the labour
  rate, plus the fixed overhead rate.
- A machine with no labour rate has its crew left out of the cost. A note above the report, on the print
  and in the CSV names those machines.
- Reasons are kept in Setup → Code tables → Downtime reasons.

## Coming from the old system

New. The old system kept down hours on bookings with no report of them.

## Related

- [Record downtime on the tablet](floor-downtime.md)
- [OEE by machine](report-oee.md)
