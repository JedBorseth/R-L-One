---
title: Accounting periods
summary: The account years and their periods, the current period invoices are issued into, and setting up the calendar.
screens: ["/finance/calendar"]
roles: [accounts, manager, admin, sales, readonly]
---

# Accounting periods

The accounting calendar: which period an invoice is issued into, and where period end happens.

## Where

Finance → **Accounting periods**. Needs `invoicing.view` to look; `periods.close` (Accounts,
Manager, Admin) to create, edit or close.

## What's on it

- **Current period**: "Period 03/2627, … to …", which period comes next, and **Before closing it**:
  pending sales invoices, issued ones not posted, supplier invoices not posted, and goods received
  and not invoiced ([close a period](close-a-period.md)).
- **Account year …** (2627 is 2026-27), one table per year: Period, From, To, Weeks (or Month),
  Status (**Closed**, **Current**, **Future**), Issued, not posted, Supplier invoices, not posted
  (by invoice date), Closed (when) and Closed by.

Buttons: **Create the first year**, **Create next year (…)**, edit a year, and **Close period
…** ([close a period](close-a-period.md)).

## Set up the first year

1. Click **Create the first year**.
2. **Account year number**: four digits, e.g. 2627 for 2026-27.
3. **Periods**: **Calendar months** (twelve, each starting on the 1st) or **Weeks**.
4. **Begins**: the first day of the year.
5. For weeks, **Weeks in each period**, separated by commas (4,4,5,4,4,5,4,4,5,4,4,5 or
   thirteen 4s), and optionally **Week 1: calendar year** and **Week 1: week number**.
6. **Save year**. The current period is the one today falls in.

## Next year

**Create next year (2728)** makes the year after the last one, the same shape, starting the
day after it ends. Do it before closing the last period of a year.

## Good to know

- A year can be edited until one of its periods is closed. Years can't overlap.
- Before there is a calendar, invoices are issued without a period.
- An invoice's period: the open period its date falls in, or the current period when its date
  is in a closed one.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Create / Update Accounting Calendar (`UTLm009`, `UTLm009a`).

## Related

- [Close a period](close-a-period.md)
