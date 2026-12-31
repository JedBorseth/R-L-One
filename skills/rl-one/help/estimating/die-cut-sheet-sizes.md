---
title: Die-cut sheet sizes (finished size, sheet size, order sheet)
summary: The four sizes of a die-cut item (blank, finished size, sheet size, order sheet), how Edit item works one out from another with width and length trim, and how the order sheet is suggested, checked against suppliers and counted.
screens: ["/specs/$specNo"]
roles: [sales, estimating, production, purchasing, manager, admin]
---

# Die-cut sheet sizes

Four sizes, named the same on quotes, the item and the die. The job sheet says **Press sheet** for
the sheet size, and a die's PO says **Die size** for the finished size.

| Size | What it is |
| --- | --- |
| **Blank** | One flat piece. Used for weight and packing. |
| **Finished size** | The size of the die, every piece included, with its **number up**. Typed in (or taken from the die), never worked out from the blank: a nested die is not the blank times the number up. |
| **Sheet size** | Finished size + trim. The sheet the machine runs (a **press sheet**). |
| **Order sheet** | What is bought. Holds one or more press sheets. |

Sizes are inches, **width × length**. Width and length are never swapped to make a sheet fit:
the flutes run the same way on every sheet.

## Where

Item page → **Edit** → **Sheet sizes**.

## Steps

1. **Die cut**: pick how the item is cut. This sets the starting trim; you can always change it.
   - **Full die cut**: trim on width and length (1" each way to start; Setup › Supplier sheet
     limits holds the amount).
   - **Partial die cut**: no trim to start. Use **Trim on** to pick **No trim**, **Width only**,
     **Length only** or **Width and length**.
   - **Box with die-cut features** (hand holes, vents): no trim, and no finished size: the sheet
     is the box's blank (times the number out).
   - **Not die cut**: the sheet size is the blank times the number out plus any trim, as before.
2. **Die number**: typing a die that is in the die register fills in its **finished size** and
   **number up** (as Number out across, along 1). Type on to a longer number and what the
   shorter one filled in goes again, unless you have typed over it.
3. **Finished size width** and **length**, and **Number out across** and **along** (number up is
   across × along).
4. **Width trim** and **Length trim**: each can be 0.
5. The **sheet size** is worked out: finished size + trim. Or type the **sheet size** and RL One
   works the finished size out: sheet size − trim. Either way the two stay in step.
6. **Order sheet**: under the sheet size. **Press sheets across** and **along** put several
   press sheets on one order sheet; **Cut-down trim** adds extra width or length for cutting it
   down (0 to start).
   - **Suggested layouts** aim close to 40 × 48 or 48 × 40, because it ships easily (the target
     is on Setup › Supplier sheet limits). They show even when the press sheet could be bought
     as it is. Press one to use it, or type your own across and along.
   - RL One counts the **order sheets** the first price break needs: quantity ÷ number up ÷
     press sheets per order sheet, no spoilage. 10,000 boxes on a 4-up die, 2 × 2 press sheets
     an order sheet, is 625 order sheets, cut down to 2,500 press sheets.
   - It checks the order sheet against the item's **board supplier**'s limits, width to width
     and length to length, and says which limit it misses and which suppliers can make it:
     "B can't make this order sheet: too short (minimum length 30"). Suppliers that can: A, D,
     E."
7. **Save**.

## Example

A finished size of 18 × 22.5 with 1" trim each way is a 19 × 23.5 sheet size. 2 × 2 press sheets make a
38 × 47 order sheet. A supplier whose minimum length is 30" can't make the 19 × 23.5 sheet, but
can make the 38 × 47 one.

## Good to know

- An item made from a die cut quote starts with the quote's number out, finished size, trim and
  sheet size.
- An item cut from **stock sheets** runs on the stock sheet: it has no order sheet of its own.
- An item saved before RL One kept these sizes orders its sheet as it is: the press sheet is
  also its order sheet. Nothing is recalculated.
- **Board to order** and the board PO buy the **order sheet**, so many of them. The job sheet
  shows both: the press sheets the job runs, and the order sheets they are cut from.
- The die record keeps the finished size and number up; trim stays on the item.

## Does the sheet fit the machine?

The quote warns when the sheet is bigger or smaller than the die cutter takes: change the number out
or the machine. The limits are on [Machines](../production/machines.md), **Sheet sizes it takes**. When
none are typed there, **Fits the machine** says the sheet was not checked.

## Related

- [Supplier sheet limits](supplier-sheet-limits.md)
- [Item page](item-page.md)
- [Box sizes, blanks and scores](box-geometry.md)
- [Dies and printing plates](../production/dies-and-plates.md)
- [Order board for jobs (Board to order)](../purchasing-stock/board-to-order.md)
