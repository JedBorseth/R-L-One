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
   Without the number, type the size ("36 x 48" or "36 48"), the customer's name or their own
   number, or part of the description: the lines like it show underneath. Tap the one you are
   counting. Working down the list, it goes on from the line you counted last; **Start from the
   top** shows it from the beginning again.
3. Type the **Quantity counted** (`1,044` is fine) and press Enter (or click **Add count**).
   The count is typed, never scanned: scan the next part or pallet with the cursor there and it
   becomes the one you are counting. With a count typed and not added yet, it asks you to add that
   first. Scanning the label of one of the list's locations picks it in step 1.
4. Carry on with the next one straight away, even while the last one is still saving: counts are
   saved one by one, in the order you typed them. **Clear** empties the fields.

A green box above the fields names what was just saved: the quantity, the part and the location. Until then the
screen says **Saving**. A count that isn't saved shows in red as "Not saved", with the quantity,
the part and why, and stays until you press **OK**.

Sometimes it has to ask. The question takes the place of the fields and says **Your count of 104 is
NOT saved yet**. Nothing else can be scanned or typed until you answer, and a next count you had
started is cleared: enter it again after. It asks when:

- **the part is on the list at another location** than the one you tapped, or at several and you
  tapped none: pick where you counted it, or say it is at this location too;
- **the pallet is at another location in the books**: press **It is here: move it to … and count it**
  when you are standing at it. The books then show a move, not a loss there and a gain here. If it
  is counted at that other location instead, press **It is at …: count it there** (only when this
  stocktake counts that location);
- **it is already counted**: the same pallet, the same part by its number, or a part by its number
  when its pallets were counted (and the other way round). It shows who counted how many and when.
  Press **Replace 140 with 104** if yours is the right count, or **Add 104 more** if it is stock
  that wasn't in the first one: another place, or another pallet.

**Don't save this count** drops it.

## When the connection drops

The screen stays as it is, and you can carry on counting. A count sent without an answer shows as
**No answer yet**: it may be saved or not. Don't enter it again. It is sent again by itself when
the connection is back, counts once, and turns green. Counts not sent yet wait behind it, and are
still there if the page is reloaded.

## Correct a count

- Under **My latest counts**, press the pencil to change how many it says, or the bin to delete it.
- For an older count, or somebody else's, scan or type the part number and press **See or correct
  its counts**.

Your counts show underneath, newest first: **When**, **Part**, **Location**, **Quantity**,
**Scanned** (or "From list"), **By**. After deleting one, the line goes back to its other counts,
or to not counted.

## Good to know

- Count by pallet number where you can: posting sets that pallet to your count. A part counted by
  part number is taken as the stock on its other pallets.
- A part spread over several pallets is counted pallet by pallet, and several people can count at
  once. When two count the same thing, the second is asked.
- Stock you find that isn't on the list gets a line of its own, with a book of 0.
- A job number isn't looked up here: the number on a load tag's barcode is its pallet number.
- The supervisor sees counts arrive live on the stocktake's page.

## Related

- [Run a stocktake](run-a-stocktake.md)
