---
title: Accounting periods
summary: The account years and their periods, the current period invoices are issued into, setting up the calendar without closing months by mistake, and opening a closed period again.
screens: ["/finance/calendar"]
roles: [accounts, manager, admin, sales, readonly]
---

# Accounting periods

The accounting calendar: which period an invoice is issued into, and where period end happens. A
closed period's sales, tax and stock figures stay as they were when it closed.

## Where

Finance → **Accounting periods**. Needs `invoicing.view` to look; `periods.close` (Accounts,
Manager, Admin) to create, edit or close, and Admin to reopen.

## What's on it

- **Current period**: "Period 03/2627, June 2026", which period comes next, and **Before closing it**:
  pending sales invoices, issued ones not posted, supplier invoices not posted, and goods received
  and not invoiced ([close a period](close-a-period.md)). They count everything dated up to the
  period's last day, older ones too.
- **Account year …** (2627 is 2026-27), one table per year: Period, From, To, Weeks (or Month),
  Status (**Closed**, **Current**, **Future**), Issued, not posted, Supplier invoices, not posted
  (by invoice date), Closed (when) and Closed by.

- **Closed and reopened**: every period closed or opened again, when, by whom and why.

Buttons: **Create the first year**, **Create next year (…)**, edit a year, **Close June 2026**
([close a period](close-a-period.md)) and, for an Admin, **Reopen May 2026**.

## Set up the first year

1. Click **Create the first year**.
2. **Account year number**: four digits, e.g. 2627 for 2026-27.
3. **Periods**: **Calendar months** (twelve, each starting on the 1st) or **Weeks**.
4. **Begins**: the first day of the year.
5. For weeks, **Weeks in each period**, separated by commas (4,4,5,4,4,5,4,4,5,4,4,5 or
   thirteen 4s), and optionally **Week 1: calendar year** and **Week 1: week number**.
6. **First open period**: starts on the first one, so nothing closes. Leave it there if invoices,
   credits, BOLs or supplier bills may still need a date in the earlier months: you can close each one
   from this page when it is finished. Choose a later one only when the months before it are done.
7. If that closes any month, a box names each one and says what can't be done in them afterwards. Type
   **CLOSE** to agree.
8. **Save year** (or **Save and close 3 periods**).

The first open period can't begin after today. Days before it count as closed, even those before the
calendar begins.

## Open a closed period again

Only an Admin can.

1. Click **Reopen May 2026**. It is always the last period closed.
2. Say why it is opened again, and click **Reopen period**.

It is the current period until somebody closes it again. To go further back, reopen the one before it,
and so on in order. Invoices that went into a later period stay there. If accounting already has the
month's figures, tell them. **Closed and reopened** keeps your name and the reason.

## Next year

**Create next year (2728)** makes the year after the last one, the same shape, starting the
day after it ends. It asks first, naming the year and its first and last day: a year can't be deleted
once it is made. Do it before the last period of a year ends.

Until it is made, an invoice, credit note or supplier bill dated in the new year has no period. The form
says "There is no accounting period for January 2027: create next year in Accounting periods". For a date
years ahead it says how far the account years must go. You can
still save and issue it: making the year puts it in the right period. Meanwhile **Accounting period** on
the invoice says "None yet".

## Good to know

- A year can be edited until one of its periods is closed. Years can't overlap.
- Before there is a calendar, invoices are issued without a period.
- An invoice's period is the open period its date falls in. One dated in a closed month is
  [issued dated today](close-a-period.md#after-it-is-closed).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Create / Update Accounting Calendar (`UTLm009`, `UTLm009a`).

## Related

- [Close a period](close-a-period.md)
