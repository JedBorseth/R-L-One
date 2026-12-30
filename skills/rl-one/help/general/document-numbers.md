---
title: Document numbers
summary: See the next number each document series will hand out, and raise a series to carry on from another system.
screens: ["/setup/sequences"]
roles: [admin, manager, sales, estimating, production, purchasing, accounts, readonly]
---

# Document numbers

"The number each document series hands out next. A series can be raised to continue from another
system, but never lowered, so numbers are never reused."

## Where

Setup → Company and access → **Document numbers**. Anyone who can view setup can look; Admin and Manager can raise a
series. The same screen holds [Lead times](lead-times.md) the **Order entry** setting and the
**Commission** words ([Sales by rep](../despatch-finance/sales-by-rep.md)).

## The series

| Series | Numbers |
| --- | --- |
| Quotes with no customer (XXX) | quotes for an unknown customer |
| Sales orders | from 300000 |
| Jobs | 10001 to 299999 |
| Purchases | every purchase order, whatever it buys (board, bought-in, sundry) |
| Goods received notes | GRNs |
| BOLs | 600001 to 699999 |
| Invoices | 500000 to 599999 |
| Manual invoices | 700000 to 899999 |
| Credit notes | from 900000 |
| Trips (RT-) | delivery trips |

The list shows each series' **Next number** and, where it has one, **Last number in range**.

## Steps

To raise a series:

1. Click **Raise** on its row.
2. Enter the **New next number** and click **Continue**.
3. Check the warning: "Numbers … to … will never be used. A series can't be lowered again
   afterwards."
4. Click **Raise to …**.

## Order entry: send new jobs for a board decision

**Send new jobs for a board decision** sets how **Send for a board decision** starts on a new order
line and when [converting a quote](../estimating/convert-a-quote.md). Ticked, every new job that
needs board goes to [Board decisions](../purchasing-stock/decide-where-board-comes-from.md) unless someone unticks
it; unticked (as it starts), jobs go to Board to order unless someone ticks it. It saves as you
click. Admin and Manager can change it. Orders already entered don't change.

## Good to know

- You'd raise a series only to carry on from numbers already used elsewhere (such as the old system
  at go-live). Day to day, nothing here needs touching.
- A series with a last number refuses to go past it, months before it would collide with the
  next range. Tell the RL One team well ahead if one is getting close.
- BOLs and invoices are numbered separately; each prints the other's number.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).

## Coming from the old system

The old system told document types apart by number range and gave a despatch note and its invoice
one number. RL One numbers all purchases from one series, and BOLs (600001 on) apart from
invoices (500xxx). A despatch brought over from the old system keeps its shared number.

## Related

- [Lead times](lead-times.md)
