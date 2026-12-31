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

1. If the list has several locations, tap where you are under **Where are you counting?** None is
   chosen for you. Left unchosen, a part is counted where the list has it.
2. In **Part or pallet number**, scan or type the code. A scanner presses Enter itself and
   moves you on to the quantity. A pallet number can be typed as `1234` or `P1234`.
   For a part number on the list, the screen names it under the field: its description, the
   customer's reference for a finished item, its location and its book quantity. A pallet number
   is looked up when you save.
   Without the number, type the size ("36 x 48"), the customer's own number or part of the
   description: the lines like it show underneath. Tap the one you are counting.
3. Type the **Quantity counted** (`1,044` is fine) and press Enter (or click **Add count**).
4. Carry on with the next one. **Clear** empties the fields.

The boxes are emptied after every count, saved or not. A count that isn't saved shows in red as
"Not saved", with the quantity, the part and why: enter it again.

It asks before saving, with nothing saved until you answer, when:

- **the part is on the list at another location** than the one you tapped, or at several and you
  tapped none: pick where you counted it, or say it is at this location too;
- **the pallet is already counted**: **Replace it** if this count is the right one, or **Add to
  it** if part of the pallet was counted before.

Your counts show underneath, newest first: **When**, **Part**, **Location**, **Quantity**,
**Scanned** (or "From list"), **By**. Delete one you got wrong; the line goes back to its other
counts, or to not counted.

## Good to know

- Count by pallet number where you can: posting sets that pallet to your count. A part counted by
  part number is taken as the stock on its other pallets.
- Each count adds to its line, so a part spread over several pallets is counted pallet by pallet,
  and several people can count the same area without overwriting each other.
- Stock you find that isn't on the list gets a line of its own, with a book of 0.
- The supervisor sees counts arrive live on the stocktake's page.

## Related

- [Run a stocktake](run-a-stocktake.md)
