---
title: Close an accounting period (period end)
summary: Close the current period so invoices issued from now on go into the next one.
screens: ["/finance/calendar"]
roles: [accounts, manager, admin]
---

# Close an accounting period (period end)

## Where

Finance → **Accounting periods** → **Close period …**. Needs `periods.close` (Accounts,
Manager, Admin).

## Before you start

- Issue the period's invoices and post what you can. The Current period box says how many are
  issued and not posted, and how many pending invoices are dated up to its last day.
- If it is the last period of the year, **Create next year** first.

## Steps

1. Click **Close period 03/2627**.
2. Read the warning: "Are you sure you wish to close the current period? Invoices issued from
   now on go into 04/2627. This cannot be undone." It also says how many invoices issued in it
   are not posted yet, and if the period hasn't ended.
3. Click **Close period**. RL One says "Period 03/2627 closed". The next period is current.

## Good to know

- It can't be undone.
- Closing doesn't wait for every invoice to be posted: an unposted invoice keeps its period
  and is posted later.
- The close is recorded with who closed it and how many invoices were still not posted.
- An invoice issued later with a date in the closed period goes into the current period.

## Coming from the old system

Replaces Period End (`SOPs010`). Its "Re-number Retained Items" and "Clearing Periods" options
are not built.

## Related

- [Accounting periods](accounting-periods.md)
- [Issue and post invoices](issue-and-post-invoices.md)
