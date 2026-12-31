---
title: Rebuild an old item from a quote
summary: Give an item from the old system a full docket (sheet, timed machine steps, partition pieces) by quoting it again and applying the quote to the same item number.
screens: ["/specs/$specNo", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Rebuild an old item from a quote

Items brought over from the old system can have a thin docket: a die cut with only a guillotine
step, or a partition shown as one small square that asks for too few sheets. **Rebuild from
quote** quotes the item again from what it already has, then puts the result on the same item. It
keeps its item number, orders, history, files and stock.

## Where

On the item page, **Rebuild from quote**. Needs `estimating.edit` (Sales / CSR, Order desk, Quoting,
Manager, Admin). Not offered on a bought-in or archived item. If somebody has started one already,
the button is **Continue rebuild** and opens their quote.

It starts from the version orders use. To start from another, open that version first. If the item
has a later version nobody has approved, you are asked which one to rebuild from, as it may hold a
correction. Pick the later one to keep its changes. Or pick the one orders use, and tick **Discard …**
if the later one is not wanted: it is marked dead.

## Steps

1. Click **Rebuild from quote**. **Quote it as** starts at the type the item looks like: change it if
   it is wrong. Click **Start the quote**.
2. The quote opens filled in from the item, with a list of what to check at the top. For a partition,
   check the number of cells and the size: old partitions often hold the size of one cell. For a
   die cut, check the die cutter and the machines. Check the board: the list says so if the item's
   board could not be read (pick the same one) or if its flute is not its style's (the board's is
   used). Nothing on the item has changed yet.
3. Correct the quote and **Save**. Then click **Apply to item …**.
4. Check the board, style and die number, and pick a machine for any step that asks for one.
5. **Prices**: keep the item's prices and charges, or use the quote's. The quote's must be approved
   first if your quotes need approval: use **Submit for approval…** in the menu on the quote's status.
6. **Approve the new version** (needs `quotes.approve`): ticked, new orders use it straight away. Left
   off, it waits as a pending version.
7. If the old version has stock, say whether it moves to the new version. Leave it if the product on
   the shelf is not the same. Only staff with `stock.edit` are asked; for others it stays, and can be
   moved on the item page later.
8. Read **Old against new**. It shows each thing that changes, and names anything the new version
   would not have. Tick **Show the … that stay the same** to see everything.
9. Click **Apply to item …**.

The item has a new version (`ZZ1001` → `ZZ1001.1`). The old version is kept as it was.

## Afterwards

- Jobs nobody has started stay on the old version. Under **Open orders still on an older version** on
  the item page, click **Switch**, then print the job sheet again.
- To stop part way, delete the quote. The item was never touched.

## Good to know

- A step shown as not on the route has no machine. Add it as on any converted item
  ([Set the route](set-an-item-route.md)).
- A partition can't be applied until the quote has its cells: the item may not say how many.
- Job notes, special requirements, customer ref, plate number, packing and delivery address come from
  the item.

## Related

- [Item page](item-page.md)
- [Change an approved item](change-an-approved-item.md)
- [Turn a won quote into an item and order](convert-a-quote.md)
