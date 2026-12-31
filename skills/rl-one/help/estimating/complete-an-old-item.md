---
title: Complete an item with something missing
summary: What "This partition has no pieces on file" and "No blank on file" mean, and how to put a partition's pieces, a blank, a board or a route on an item from the old system.
screens: ["/specs/$specNo"]
roles: [sales, estimating, production, purchasing, manager, admin]
---

# Complete an item with something missing

Some items came from the old system without everything a job needs: a partition with only a name
and a size, a box with no blank, an item with no board or no route. RL One doesn't make the
missing figures up. It says what is missing, and leaves the sheets out until the item has it.

## Where it says so

- **On an order line** (Sales → Orders → New order), under the item, with **Complete the item**.
  You can still enter the order.
- On the **job's page** and at the top of the **item's page**.
- In **Board decisions** ("sheets not known") and **Board to order**, with a link to the item.
- On the **job sheet**: a dashed box in place of the drawing ("This partition has no pieces on
  file" or "No blank on file"), and **Not known** for the sheets.
- On a **production tag**: **No steps** as the next place, when the job has no route.

A kit and an item bought in are never asked for these, and hand work is not asked for a blank or a
board.

## Put a partition's pieces on file

Needs `estimating.edit`. Works on an approved or ordered item too.

1. Open the item. In **Details** → **Partition pieces** press **Put the pieces on file**.
2. Type the **Cells along** and **Cells across**. The pieces and slots fill in for a plain grid;
   type over them when the partition has air cells or fewer slots.
3. Type the **whole partition's** Length, Width and Height. When the item only has one cell's
   size, **Use that size** multiplies it by the cells; take the board's thickness off or add it as
   you would by hand.
4. Check the **Sheet width** and **Sheet length** the pieces are cut from. **Partitions a sheet**
   shows how many fit with the strips along
   the sheet; type another number if you cut them otherwise.
5. Give a reason if it asks (the item has been ordered), and press **Save pieces**.

Jobs not started take the new pieces: their sheets are worked out, and their job sheet draws the
strips and slots. Print the job sheet again if it was already printed. **Edit pieces** changes
them later.

All the pieces come from one sheet here. When the long and short pieces are each cut from a sheet of
their own, or are die cut separately, [requote the item](requote.md) instead.

## The rest

- **A blank or a board**: **Edit** on the item's **Design** panel.
- **A route**: **Edit** on the **Route** panel. An approved item with no route at all can be given
  its first one without a new version ([Set an item's route](set-an-item-route.md)).

## Related

- [Item page](item-page.md)
- [Change an approved item](change-an-approved-item.md)
- [Print job sheets](../production/print-job-sheets.md)
- [Board to order](../purchasing-stock/board-to-order.md)
