---
title: Add or edit a stock part
summary: Add a board sheet size, trim (offcuts), a chipboard roll or another stocked item, or change a part's description, cost and stock levels.
screens: ["/stock", "/stock/$partId", "/stock/board"]
roles: [purchasing, production, manager, admin]
---

# Add or edit a stock part

Finished parts are made by sales orders, so they are edited here but not added. Board sizes
(stock sheets and custom sheets), trim, rolls and other items (tape, pallets, sundries kept in
stock) are added here.

## Where

Inventory → **New part**; Inventory → Board inventory → **New sheet size**; **Edit part** on a part. Needs
`stock.edit` (Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin).

## Add a part

1. Click **New part**, and choose the **Type**: **Board**, **Trim (offcut)**, **Roll** or
   **Other item**.
2. Fill in what that type needs:
   - **Board**: the **Grade**, **Width (in)** and **Length (in)** (like `48.5` or `48 1/2`).
     Leave **Part no.** blank to number it from the grade and size in inches, for example
     `ECT 32 C-48x96`.
   - **Trim (offcut)**: like board, the **Grade**, **Width (in)** and **Length (in)** of the
     offcuts. Leave **Part no.** blank to number it `TRIM ` and the grade and size, for example
     `TRIM ECT 32 C-24x30`.
   - **Roll**: **Grade** (like `40pt chipboard`), **Roll width (in)** and **Basis weight (lb /
     MSF)**. Leave **Part no.** blank to number it from the grade and width.
   - **Other item**: a **Part no.** (like `ZZ-TAPE-48`) and **Unit**.
3. **Description**.
4. The cost: **Cost per sheet** (board), **Cost per lb** (roll) or **Unit cost**. Shown only
   with `costs.view`.
5. **Minimum stock** and **Re-order level**.
6. For board, tick **Stock sheet** if it is kept in stock for any job. Leave it unticked for a
   custom sheet, bought for one job. Trim is never a stock sheet, so it has no tick box.
7. Click **Add part**.

## Edit a part

Click **Edit part**, change the description, unit, cost, minimum, re-order level, **Maximum stock** (finished items), **Stock
sheet** (not on trim), **Used in our warehouse** or **Active**, and click **Save part**. An
inactive part drops out of the stock list and pickers. The unit can't be changed while the part has
stock or is on order. A part ticked **Used in our warehouse**
lists under Inventory's **Warehouse use** tab and gets the **Used in warehouse** button
([Used in warehouse](used-in-warehouse.md)).

## Good to know

- Adding a board part for a grade and size that already has one is refused, whatever its number.
  Trim of a size is a part of its own, apart from full sheets of that size: one trim part a
  grade and size.
- Bring trim into stock with [Add trim](trim.md), or move unused board onto it with
  **Transfer** ([Transfer and allocate](transfer-and-allocate-stock.md)): board moves to any
  board part, stock sheet, custom sheet or trim.
- Trim is issued to jobs like any other board. It is never bought, so it is not on Board inventory's
  re-order list.
- Older board part numbers keep their sizes in sixteenths of an inch; the size shows beside
  them in inches. Where you choose a board, the list shows its grade and size in inches instead
  of the part number, and typing a size (`48 x 96`) finds it.
- A board size has to exist before it can go on a PO line.

## Related

- [Board inventory](reorder-stock-sheets.md)
- [Set minimum stock](set-minimum-stock.md)
- [Order chipboard rolls](order-chipboard-rolls.md)
