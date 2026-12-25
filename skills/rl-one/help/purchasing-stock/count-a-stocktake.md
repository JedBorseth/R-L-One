---
title: Count stock on a phone or tablet
summary: Scan or type a part or pallet number and the quantity to count a stocktake from the floor.
screens: ["/stock/stocktakes/$stocktakeId/count"]
roles: [purchasing, production, manager, admin]
---

# Count stock on a phone or tablet

The counting screen is made for phones and tablets: big buttons, and a code field that takes a
USB or Bluetooth barcode scanner acting as a keyboard.

## Where

Inventory → Stocktakes → the stocktake → **Count**. Needs `stock.edit`.

## Steps

1. In **Part or pallet number**, scan or type the code. A scanner presses Enter itself and
   moves you on to the quantity. A pallet number can be typed as `1234` or `P1234`.
   For a part number on the list, the screen names it under the field: its description, the
   customer's reference for a finished item, its location and its book quantity. A pallet number
   is looked up when you save.
2. Type the **Quantity counted** and press Enter (or click **Add count**).
3. Carry on with the next one. **Clear** empties the fields.

Your counts show underneath, newest first: **When**, **Part**, **Location**, **Quantity**,
**Scanned** (or "From list"), **By**. Delete one you got wrong; the line goes back to its other
counts, or to not counted.

## Good to know

- Each count adds to its line, so a part spread over several pallets is counted pallet by pallet,
  and several people can count the same area without overwriting each other.
- Stock you find that isn't on the list gets a line of its own, with a book of 0.
- The supervisor sees counts arrive live on the stocktake's page.

## Related

- [Run a stocktake](run-a-stocktake.md)
