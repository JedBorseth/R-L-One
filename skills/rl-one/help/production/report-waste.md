---
title: Waste report
summary: Scrap booked against jobs, by machine and by waste reason, with each machine's scrap percentage.
screens: ["/reports/waste"]
roles: [production, manager, admin, readonly]
---

# Waste report

How much was scrapped, where and why.

## Where

Reports → Production reports → **Waste**. Needs `production.view`.

## Steps

1. Set **From**, **To** and **Machine**.
2. **Scrap by machine** shows each machine's Good, Scrap and **Scrap %**.
3. **By**: Machine (the default) or Reason, to group the bookings underneath.

## The columns

Date, Machine, Reason, Operator, Job, Customer PO, Item, Scrap, Scrap sq ft.

## Good to know

- **Scrap %** = scrap ÷ (good + scrap) on the machine, whatever the reason.
- "No reason given" collects scrap booked without a reason.
- Reasons are kept in Setup → Code tables → Waste reasons.
- Leftover stock written off when a job closes is not scrap here; it is on the job.

## Coming from the old system

New. The old system recorded scrap on bookings with no report by reason.

## Related

- [Using the production reports](production-reports.md)
