---
title: Ink to order
summary: Inks short for open jobs and stock ink below its minimum, by supplier, in whole pails, raised as one ink PO.
screens: ["/stock/ink-to-order"]
roles: [purchasing, manager, admin]
---

# Ink to order

Lists the inks to buy, by supplier, with the amount to order already worked out, so you can raise
the ink PO in one go.

## Where

Purchasing → **To order** → **Ink** (a tab of [To order](to-order.md)), **Ink to order** on the [Ink](ink.md) screen, or the dashboard's
Waiting on you (**Ink to order** and **Ink below minimum**). Seeing it needs `stock.view`;
raising the PO needs `purchasing.edit`.

## Why an ink is listed

- **Short for jobs**: what is on hand (not held for a job) and on order does not cover the open
  jobs still to print with it. The jobs are listed under it, due first. With a **Used per job**
  amount, each job needs that much; without one, any ink on hand is enough.
- **Below minimum** (stock ink): on hand plus on order is below the minimum, or at or below the
  re-order level.

## The amount proposed

What the open jobs need plus, for stock ink, its minimum (or re-order level if higher), less what
is on hand and on order; never less than the ink's **Order at least** amount, and at least one
unit when it is short and no amount per job is set. Whole units, and whole pails for ink bought in
pails: 30 litres short is 2 pails, 40 litres. **Free** shows the pails on hand under it.

## Steps

1. Untick any ink you don't want to order now.
2. Change **To order** if you want a different amount. For ink in pails, type the **pails** or the
   litres: RL One works out the other (3 pails = 60 LTR). The PO is in litres.
3. Type a **Price** to override the price on file, or leave it blank.
4. Pick the **Due** date if you know it.
5. Click **Raise ink PO**. RL One raises one sundry PO to the supplier, each ink a line in its own
   unit, and opens it.

**Back to the proposal** throws away your changes. Inks with no supplier on file are listed
under **No supplier on file**: set the supplier on the ink first.

## Good to know

- Receive the PO in [Receive goods](receive-goods.md); the ink goes into stock.
- Until the ink is in, jobs that need it show **Ink to order** or **Ink on order** on planning, the
  jobs list, the job page and the tablet.

## Coming from the old system

New in RL One: the old system bought ink on sundry POs by description, with no stock check.

## Related

- [Ink](ink.md)
- [Raise a purchase order](raise-a-purchase-order.md)
