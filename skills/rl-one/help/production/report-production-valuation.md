---
title: Production valuation
summary: The standard labour and fixed overhead value of what was made, by machine or by job.
screens: ["/reports/production-valuation"]
roles: [manager, admin, accounts]
---

# Production valuation

The standard value of what was made: standard machine and crew hours at each machine's labour
and fixed overhead rates.

## Where

Reports → Production reports → **Production valuation**. Needs `costs.view` (Order desk, Quoting,
Purchasing, Accounts, Manager, Admin). The Production / Planning role does not see it.

## Steps

1. Set **From**, **To** and **Machine**.
2. **By**: Machine (the default) or Job.
3. Tick **Full crew in setup** to value setup with the whole crew; otherwise setup is valued at
   one person, as quoting costs it.

## The columns

Machine, Job, Customer PO, Order, Item, Customer ref, Customer, Good, Sq ft, Std machine h, Std
labour h, Labour value, Fixed overhead, Total value.

## Good to know

- Hand work is valued with the crew booked and no setup, the same as the job's labour.
- A machine with no labour rate makes its labour $0.00. A note above the report, on the print and in the
  CSV names those machines: set the rate in Setup → [Machines](machines.md).

## Coming from the old system

Replaces Production Valuation (`PCKp063`).

## Related

- [Using the production reports](production-reports.md)
