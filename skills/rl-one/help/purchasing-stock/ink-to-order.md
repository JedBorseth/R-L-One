---
title: Ink to order
summary: Inks short for open jobs and stock ink below its minimum, by supplier, in whole pails; change the amounts and create one ink PO per supplier, and count ink on hand on the same screen.
screens: ["/stock/ink-to-order"]
roles: [purchasing, manager, admin]
---

# Ink to order

Lists the inks to buy, by supplier, with the amount to order already worked out. You can change
the amounts, add an ink, and create the ink PO in one go. Below the list, **Count on hand** lets
you correct what RL One thinks is on the shelf, for any ink.

## Where

Purchasing → **To order** → **Ink** (a tab of [To order](to-order.md)), **Ink to order** on the
[Ink](ink.md) screen, or the dashboard's Waiting on you (**Ink to order** and **Ink below
minimum**). Seeing it needs `stock.view`; creating the PO needs `purchasing.edit`; counting ink
needs `stock.adjust`.

## What each row shows

- **Ink**, and on a wide screen its **Type** and **Customer**.
- **Why**: **Short for jobs** (what is on hand, not held for a job, plus what is on order doesn't
  cover the open jobs still to print with it), **Below minimum** (stock ink: on hand plus on
  order is below the minimum, or at or below the re-order level), or both.
- **Needed by**: the day the first job needs the ink: the day it is planned to run, or its due
  date if it isn't planned yet. **First job** is that job.
- **On hand**, with the pails beside it. **Free** is what is not held for a job, when that is less.
- **Last counted**: when and by whom. **Count due** means it hasn't been counted in 30 days (or
  what is set on [Company details](../general/company-details.md)), or ever.
- **Jobs need**: the open jobs times the ink's **Used per job** amount (or just the number of
  jobs, when no amount is set). Click it to see every job waiting, with its customer, run day and
  due date.
- **On order**: still to come on open POs.
- **To order**: the suggested amount, which you can change.

A laptop leaves out **Type**, **Customer**, **First job**, **Free**, **Last counted** and
**Minimum**. **Count on hand** below shows when each ink was last counted.

## The amount suggested

What the open jobs need plus, for stock ink, its minimum (or re-order level if higher), less what
is on hand and on order; never less than the ink's **Order at least** amount, and at least one
unit when it is short and no amount per job is set. Whole units, and whole pails for ink bought in
pails: 30 litres short is 2 pails, 40 litres.

## Create the ink PO

1. Untick any ink you don't want to order now.
2. Change **To order**, up or down, if you want a different amount. For ink in pails, type the
   **pails** or the litres: RL One works out the other (3 pails = 60 litres). Once changed,
   **Suggested** shows what it was. The PO is in litres.
3. To top up the order, pick an ink in **Add an ink**: any ink in use from this supplier that isn't
   suggested. It starts at one pail (or its **Order at least** amount). The **x** takes it off.
4. Type a **Price** to override the price on file, or leave it blank.
5. Pick the **Due** date if you know it. If it is after the day a job needs the ink, **Needed by**
   turns red and a warning under the list says the ink **won't arrive in time**, and for which job.
6. Click **Create ink PO**. RL One makes one sundry PO to the supplier, each ink a line in its own
   unit, and opens it. You can still change it there until it is printed or sent.

Each supplier has its own section and its own PO, so inks from different suppliers never share a
PO. Inks with no supplier on file are listed under **No supplier on file**: pick the supplier in
**Order from**; each of those inks keeps that supplier for next time.

**Back to the suggestions** throws away your changes.

Once the PO is created the ink is on order and drops off the list. If you ordered less than was
needed, it stays on the list with the rest.

## Count on hand

The ink booked to each job is only a guess, so on hand drifts from what is on the shelf. A wrong
on hand gives a wrong order, so count it here.

1. Click the **On hand** figure of an ink: in its row above, or in **Count on hand**, which lists
   every ink in use, on the order or not. **Find an ink** narrows the list.
2. Type the **Full pails** and pick the **Part pail** (1/4, 1/2 or 3/4) if there is one; RL One
   works out the litres. Or click **Count in litres instead** and type the amount. An ink not bought
   in pails is counted in its own unit.
3. Add a **Note** if you want, then **Save count**.

What you count replaces on hand straight away, and the suggested order updates. The count goes in
the ink's stock history as a stock adjustment, reference "Ink count", with the old and new amounts,
who and when ("Ink count: was 40 litres, counted 10 litres"). A count that finds what RL One already had
changes nothing but still counts as the last count. Jobs already costed keep their cost.

If stock moved after you typed the count (ink booked to a job, goods received), RL One refuses it:
check the shelf and count again.

## Good to know

- Receive the PO in [Receive goods](receive-goods.md); the ink goes into stock.
- Until the ink is in, jobs that need it show **Ink to order** or **Ink on order** on planning, the
  jobs list, the job page and the tablet.

## Coming from the old system

New in RL One: the old system bought ink on sundry POs by description, with no stock to check or
count.

## Related

- [Ink](ink.md)
- [Raise a purchase order](raise-a-purchase-order.md)
- [Company details](../general/company-details.md)
