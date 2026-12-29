---
title: Roll stock to order
summary: A full truck of rolls proposed for each roll supplier, edited and raised as one roll PO.
screens: ["/stock/rolls-to-order"]
roles: [purchasing, manager, admin]
---

# Roll stock to order

Rolls are ordered a full truck at a time from each supplier. This screen works out what each
width is short and proposes a full truck, which you can change before raising one roll PO.

## Where

Purchasing → **To order** → **Rolls** (a tab of [To order](to-order.md)), or **Roll stock to
order** on the dashboard's Waiting on you. Seeing it needs `stock.view`; raising the PO needs
`purchasing.edit`.

## How the truck is worked out

For each width stocked from the supplier (its grades' widths in [Roll grades](roll-grades.md)):

1. **Short (rolls)**: open job demand plus the minimum on hand, less what is on hand and on
   order, in whole rolls of the width's full-roll weight. A job with a roll planned counts on
   the planned roll's width (the feet held), once, and not again at its best-fit width.
2. The shortages go on the truck first.
3. Then rolls of the most-used widths (issued in the last 90 days plus open demand) until the
   truck holds a **full truck**, never past its most rolls or weight limit. With nothing used
   yet, the top-up is shared evenly.

A width short now is counted in the "widths short" badge. A truck that has to go over its
maximum to cover the shortages says so; shortages are never cut.

## Steps

1. Check the **Rolls to order** for each width and change any you want. **To fill the truck** is
   how many of them are there only to make a full truck.
2. Type the **Price per ton**, in the supplier's currency, or leave it blank for the last price
   paid for each roll (converted, when it was paid in another currency).
3. Pick the **Due** date if you know it.
4. Click **Raise roll PO**. RL One raises one board PO for the supplier, each width a line in
   pounds priced per ton, to general stock, and opens it. A width with no roll part yet gets
   one.

**Back to the proposal** throws away your changes.

## Good to know

- Receive the rolls on the PO as usual: each roll is weighed and booked in at its actual weight
  ([Receive goods](receive-goods.md)).
- The dashboard's **Roll stock to order** counts the widths below their minimum or with more job
  demand than stock.

## Coming from the old system

New in RL One: the old system had no roll stock.

## Related

- [Roll stock](roll-stock.md)
- [Roll grades](roll-grades.md)
- [Order chipboard rolls](order-chipboard-rolls.md)
