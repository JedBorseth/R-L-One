---
title: Roll grades
summary: Set up each roll grade's basis weight, caliper and widths stocked, and each roll supplier's truck.
screens: ["/setup/roll-grades"]
roles: [admin, manager, purchasing]
---

# Roll grades

Masonite and chipboard rolls are bought by the ton and used in linear feet. Each grade's basis
weight is what turns a roll's weight into square feet and linear feet everywhere in RL One:
Roll stock, Roll stock to order and the job demand on rolls. Nothing is set up for you: enter
your own grades.

## Where

Setup → Board and styles → **Roll grades**. Anyone signed in can look;
changing it needs `rates.edit` (Quoting, Manager, Admin).

## Add a grade

1. Click **New roll grade**.
2. **Code**: the grade exactly as items name their board grade (e.g. `ZZCHIP`). Open jobs on
   items of that grade count as demand on the rolls. Name it as the quoting rates name the
   chipboard or roll stock ("40pt chip" and "40 pt chipboard" match): converting a chipboard
   partition or sheeter quote then puts it on the item.
3. **Basis weight (lb per 1,000 sq ft)** and **Caliper (pt)** (thousandths of an inch, optional)
   from the mill's spec sheet.
4. **Supplier**: where the grade comes from. Converting a quote needs it to add the grade to the
   board list. Its widths are what that supplier's truck is built
   from.
5. Tick **Directional** when sheets must follow the grain: RL One then never turns a sheet on the
   roll when it works out the best width.
6. **Add width** for each width you stock (36", 42", 48" ...), with **Min on hand (rolls)** and
   **Full roll (lb)**, what a full roll of that width usually weighs. The roll weight turns rolls
   into pounds when ordering a truck.
7. Click **Add grade**.

Click a grade's row to change it. Changing the basis weight changes every roll of the grade.
**Remove grade** takes it out of setup; its rolls and their stock stay.

## Truck rules per supplier

Each roll supplier (named on a grade) has a row. A **Full truck** is the minimum order in rolls:
22 until you change it ("(default)" shows until you save one). **Most rolls** and **Weight
limit (lb)** are for a truck limited by count or weight; leave them blank for no limit. Click a
row to change it, or **Supplier rules** to add one for a supplier.

## Good to know

- Tons are short tons of 2,000 lb throughout.
- Square feet = pounds ÷ basis weight × 1,000; linear feet = square feet ÷ (width in inches ÷ 12).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

New in RL One: the old system had no roll stock.

## Related

- [Roll stock](roll-stock.md)
- [Roll stock to order](roll-stock-to-order.md)
