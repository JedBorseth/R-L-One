---
title: Close an accounting period (period end)
summary: What to finish first (pending invoices, supplier invoices, goods not invoiced), closing the period so its figures stay as they are, and what happens to documents dated in it afterwards.
screens: ["/finance/calendar"]
roles: [accounts, manager, admin]
---

# Close an accounting period (period end)

## Where

Finance → **Accounting periods** → **Close June 2026** (the current period). Needs `periods.close` (Accounts,
Manager, Admin).

## Before you start

**Before closing it**, in the Current period box, lists what is left, each with a link:

- **Pending sales invoices** dated up to its last day. Issue them first: once the period is closed,
  they are issued dated today and count in the next period.
- **Issued invoices not marked posted**, dated up to its last day. These keep their period and can be
  posted later.
- **Supplier invoices** dated up to its last day and not marked posted.
- **Goods received and not invoiced** at its last day: what to accrue.
- If it is the last period of the year, **Create next year** first.

## Steps

1. Click **Close June 2026**.
2. Read what it says. If sales invoices are still pending it says so in amber: cancel and issue them
   first to keep them in this period. It warns when the month hasn't ended yet: what is invoiced and
   shipped in the days left goes into the next one. It also says how many invoices and supplier
   invoices are not posted yet.
3. Click **Close period**. RL One says "June 2026 closed". The next period is current.

## After it is closed

Its sales, tax and stock figures can't change:

- **An invoice still to issue** that is dated in it is issued dated today, and its due date follows. The
  Issue box says so first. A date typed in the closed month is refused.
- **An issued invoice** dated in it keeps its date, quantities, prices and tax. Credit it, dated today,
  and bill it again. Its PO, notes, costs and income accounts can still be
  [amended](amend-an-issued-invoice.md).
- **An issued credit note** dated in it can't be voided: bill the amount back on a
  [manual invoice](raise-a-manual-invoice.md).
- **A supplier's bill or credit** that comes in late keeps the supplier's own date, for its due date and
  your records, and counts in the current period. The form says so
  ([Supplier invoices](../purchasing-stock/match-a-supplier-invoice.md)).
- **BOLs, returns, receipts and stock** can't be dated in it.

A form that takes a date says so under the date, with the first day you can use. Today always works.

## Good to know

- Closed by mistake, or something is wrong in it? An Admin can
  [open it again](accounting-periods.md#open-a-closed-period-again), with a reason.
- Closing doesn't wait for every invoice to be posted: an unposted invoice keeps its period
  and is posted later.
- The close is recorded with who closed it, and how many sales invoices were pending or not posted
  and supplier invoices not posted.

## Coming from the old system

Replaces Period End (`SOPs010`). Its "Re-number Retained Items" and "Clearing Periods" options
are not built.

## Related

- [Accounting periods](accounting-periods.md)
- [Issue and post invoices](issue-and-post-invoices.md)
- [Supplier invoices](../purchasing-stock/match-a-supplier-invoice.md)
- [Sales tax](sales-tax.md)
