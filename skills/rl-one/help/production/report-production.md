---
title: Production report
summary: Quantities and hours booked, by day, operator, machine and job, with good per run hour and square feet.
screens: ["/reports/production"]
roles: [production, manager, admin, readonly]
---

# Production report

What each operator booked on each machine, job and day: setup, run and down hours, good and
scrap.

## Where

Reports → Production reports → **Production report**. Needs `production.view`.

## Steps

1. Set **From**, **To** and **Machine**.
2. **Group by**: Day (the default), Machine or Operator.
3. Read the subtotals and the total. **Download CSV** or **Print**.

## The columns

Date, Operator, Crew, Machine, Job, Customer PO, Order, Item, Customer ref, Customer, Setup h,
Run h, Down h, Good, Scrap, Good per run h, Sq ft.

## Good to know

- "No operator named" groups bookings made before every booking needed an operator.
- Good per run hour leaves out crew bookings (no hours).

## Coming from the old system

Replaces the Production Report (`PCKp073`). Area is in square feet, not square metres.

## Related

- [Using the production reports](production-reports.md)
