---
title: Add or edit a stock part
summary: Add a board sheet size, a chipboard roll or another stocked item, or change a part's description, cost and stock levels.
screens: ["/stock", "/stock/$partId", "/stock/board"]
roles: [purchasing, production, manager, admin]
---

# Add or edit a stock part

Finished parts are made by sales orders, so they are edited here but not added. Board sizes,
rolls and other items (tape, pallets, sundries kept in stock) are added here.

## Where

Stock → **New part**; Stock → Board stock → **New sheet size**; **Edit part** on a part. Needs
`stock.edit` (Purchasing / Stores, Production / Planning, Manager, Admin).

## Add a part

1. Click **New part**, and choose the **Type**: **Board**, **Roll** or **Other item**.
2. Fill in what that type needs:
   - **Board**: the **Grade**, **Width (in)** and **Length (in)** (like `48 1/2` or `48.5`).
     Leave **Part no.** blank to number it from the grade and size in inches, for example
     `ECT 32 C-48x96`.
   - **Roll**: **Grade** (like `40pt chipboard`), **Roll width (in)** and **Basis weight (lb /
     MSF)**. Leave **Part no.** blank to number it from the grade and width.
   - **Other item**: a **Part no.** (like `ZZ-TAPE-48`) and **Unit**.
3. **Description**.
4. The cost: **Cost per sheet** (board), **Cost per lb** (roll) or **Unit cost**. Shown only
   with `costs.view`.
5. **Minimum stock** and **Re-order level**.
6. For board, tick **Stock board size** if it is kept in stock for any job, not bought for one.
7. Click **Add part**.

## Edit a part

Click **Edit part**, change the description, unit, cost, minimum, re-order level, **Stock board
size** or **Active**, and click **Save part**. An inactive part drops out of the stock list and
pickers.

## Good to know

- Adding a board part for a grade and size that already has one is refused, whatever its number.
- Older board part numbers keep their sizes in sixteenths of an inch; the size shows beside
  them in inches everywhere.
- A board size has to exist before it can go on a PO line.

## Related

- [Board stock](reorder-stock-sheets.md)
- [Set minimum stock](set-minimum-stock.md)
- [Order chipboard rolls](order-chipboard-rolls.md)
