---
title: Close an accounting period (period end)
summary: What to finish first (pending invoices, supplier invoices, goods not invoiced), then close the period so invoices issued from now on go into the next one.
screens: ["/finance/calendar"]
roles: [accounts, manager, admin]
---

# Close an accounting period (period end)

## Where

Finance → **Accounting periods** → **Close period …**. Needs `periods.close` (Accounts,
Manager, Admin).

## Before you start

**Before closing it**, in the Current period box, lists what is left, each with a link:

- **Pending sales invoices** dated up to its last day. Issue them first: once the period is closed,
  issuing one puts it in the next period, whatever its date.
- **Issued invoices not marked posted**. These keep their period and can be posted later.
- **Supplier invoices** dated up to its last day and not marked posted.
- **Goods received and not invoiced** at its last day: what to accrue.
- If it is the last period of the year, **Create next year** first.

## Steps

1. Click **Close period 03/2627**.
2. Read the warning: "Are you sure you wish to close the current period? Invoices issued from
   now on go into 04/2627. This cannot be undone." If sales invoices are still pending it says so
   in amber: cancel and issue them first to keep them in this period. It also says how many
   invoices issued in it, and supplier invoices, are not posted yet, and if the period hasn't ended.
3. Click **Close period**. RL One says "Period 03/2627 closed". The next period is current.

## Good to know

- It can't be undone.
- Closing doesn't wait for every invoice to be posted: an unposted invoice keeps its period
  and is posted later.
- The close is recorded with who closed it, and how many sales invoices were pending or not posted
  and supplier invoices not posted.
- A supplier invoice has no period of its own: its date says which it is in. Once a period is closed,
  no supplier invoice or credit note can be entered with a date in it, so enter them first. One already
  there can still be corrected and marked posted.
- An invoice issued later with a date in the closed period goes into the current period.

## Coming from the old system

Replaces Period End (`SOPs010`). Its "Re-number Retained Items" and "Clearing Periods" options
are not built.

## Related

- [Accounting periods](accounting-periods.md)
- [Issue and post invoices](issue-and-post-invoices.md)
- [Supplier invoices](../purchasing-stock/match-a-supplier-invoice.md)
- [Sales tax](sales-tax.md)
