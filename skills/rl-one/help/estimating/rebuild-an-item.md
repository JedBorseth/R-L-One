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
   used). If the item was changed after it was costed (a new sheet, trim or step), the quote starts
   from the item as it is now, and the list says so. Nothing on the item has changed yet.
3. Read **Applying the quote as saved would change on the item**, under the list. Each sheet size,
   trim, blank or machine step that would change is shown old → new. To leave one as it is, click
   **Keep …'s** beside it; **Undo** goes back to the quote's. A kept step is on the route, but its
   cost is not in the quote.
4. Look at the prices. They start at what the quote works out from today's costs, not at what the item
   sells at. Under each one is the item's **approved** price at that quantity and how far off it this
   one is ("this is 4.2% less"). To quote the approved prices, click **Use the approved prices**. If an
   approved increase starts later, a line says when; the button takes today's prices.
5. Correct the quote and **Save**: the list is worked out again. Then click **Apply to item …**.
6. Check the board, style and die number, and pick a machine for any step that asks for one. The item
   keeps its own board where the quote is of the same one: if the quote was priced on another supplier,
   it says so under the board. Pick that supplier's board if it is listed, or check the price.
7. **Prices**: keep the item's prices and charges, or use the quote's. The quote's must be approved
   first if your quotes need approval: use **Submit for approval…** in the menu on the quote's status.
   **Prices against the new cost** lists each quantity's price beside what the item now costs (for staff
   who see both). If one is **Below cost**, use the quote's prices, or tick **Apply it at these prices
   anyway**.
8. **Approve the new version** (needs `quotes.approve`): ticked, new orders use it straight away. Left
   off, it waits as a pending version.
9. If the old version has stock, say whether it moves to the new version. Leave it if the product on
   the shelf is not the same. Only staff with `stock.edit` are asked; for others it stays, and can be
   moved on the item page later.
10. Read **Old against new**. It shows each thing that changes, and names anything the new version
   would not have. The **Keep …'s** buttons are here too. Tick **Show the … that stay the same** to see everything.
11. Click **Apply to item …**. If the connection drops before RL One answers, the window says so: it
    may have gone through. Press the button again; it won't make a second version.

The item has a new version (`ZZ1001` → `ZZ1001.1`). The old version is kept as it was.

## Afterwards

- Jobs nobody has started stay on the old version. Under **Open orders still on an older version** on
  the item page, click **Switch**, then print the job sheet again.
- To stop part way, delete the quote. The item was never touched.

## Good to know

- Only want to send the customer the item's prices? Don't rebuild it: use
  [Print prices](print-item-prices.md).
- The item keeps its style, unless you quote it as something else or pick another style.
- A step shown as not on the route has no machine. Add it as on any converted item
  ([Set the route](set-an-item-route.md)).
- A partition can't be applied until the quote has its cells: the item may not say how many.
- Job notes, special requirements, customer ref, plate number, packing and delivery address come from
  the item.

## Related

- [Item page](item-page.md)
- [Change an approved item](change-an-approved-item.md)
- [Turn a won quote into an item and order](convert-a-quote.md)
