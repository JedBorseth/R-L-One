---
title: Used in warehouse
summary: Take stock boxes our own warehouse team used out of stock, recorded as warehouse use, and list the parts the warehouse uses together.
screens: ["/stock", "/stock/$partId", "/stock/movements"]
roles: [purchasing, manager, admin]
---

# Used in warehouse

Some stock boxes are used by our own warehouse team. They never ship on a BOL, so without this
the count goes wrong. **Used in warehouse** takes them out of stock and records it as
**Warehouse use**, with who did it and when, apart from count corrections
([Adjust stock](adjust-stock.md)) and customer shipments.

## Where

Needs `stock.adjust` (Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin), the
same as adjusting stock.

- A part's page → **Used in warehouse**.
- Inventory → click a part → **Used in warehouse** on its sheet.

The button shows on **Finish stock** parts (our own stock boxes) and on any part ticked **Used in
our warehouse**. It is greyed out when the part has no free stock.

## Take stock out

1. Click **Used in warehouse**.
2. **Quantity used**: how many the warehouse took.
3. **Take from** (only when the part has more than one free pallet): **Oldest pallets first**, or
   one pallet.
4. **Date**: the day they were used, today unless you change it. The stock value at a date goes by
   it.
5. **Note (optional)**, for example "Packing bench".
6. Click **Take out of stock**.

Only free stock is taken. Stock allocated to a job is never used, and you can't take more than
is free (or more than the chosen pallet holds).

## Mark the parts the warehouse uses

On a part, click **Edit part**, tick **Used in our warehouse** and click **Save part** (needs
`stock.edit`). The part then:

- lists under the **Warehouse use** tab of [Inventory](stock.md), with every other part the
  warehouse uses, whatever its type;
- shows a **Used in our warehouse** badge on its sheet, and **Used in our warehouse: Yes** on its
  page;
- gets the **Used in warehouse** button, even when it is not finish stock.

## Good to know

- In the [Inventory audit](stock-audit.md) each take is a **Warehouse use** movement, reference
  "Warehouse use", with the note as its reason and the person in **By**. Filter the audit by
  **Type** › Warehouse use to see all of them.
- Taking from several pallets writes one movement for each pallet.
- Stock value drops by each pallet's own unit cost, as with any stock that leaves. Nothing is
  posted to QuickBooks, the same as adjustments: the stock valuation is what changes.
- To undo a mistake, add the stock back with [Adjust stock](adjust-stock.md) and say why.

## Coming from the old system

The old system has no warehouse use: stock the warehouse used was written off with Adjust Pallet
Stock (`PCKt010`). RL One keeps it apart so the audit shows count corrections and the
warehouse's own use separately.

## Related

- [Adjust stock](adjust-stock.md)
- [Inventory](stock.md)
- [Inventory audit](stock-audit.md)
