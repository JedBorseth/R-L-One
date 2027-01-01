---
title: Copy, move, renumber, archive or delete items
summary: Copy an item for the same or another customer, move it to another customer, give it a new item number, archive one or many old items, restore them, or delete unused items for good.
screens: ["/specs/$specNo", "/specs"]
roles: [estimating, sales, manager, admin]
---

# Copy, move, renumber, archive or delete items

Housekeeping on items. Every copy, move, renumber, archive and restore is written to the item's
**History** tab with who did it and why. All need `estimating.edit`, except renumbering,
archiving old items in bulk and deleting items for good, which only managers and admins can do
(`setup.edit`).

## Copy an item

On the item page, **Copy**. Pick the **Customer** (the same or another) and click **Copy item**.
The copy gets a new item number and starts **Pending**, with this version's design, route, price
breaks and charges. Customer prices, stock and orders stay with the original.

A copy for **another** customer leaves behind what is the first customer's:

- **Blank**: their references (the "Your ref" on paperwork), delivery address, contact, print
  plate, special requirements, internal and external notes.
- **Off**: fixed prices, minimum order values, a pallet quantity they fixed, labels per pallet and
  their maximum pallet height. A pallet charge goes to the default price.
- **Kept**: the description, sizes, board, die, print colours, job notes, packing, route, price breaks at
  today's prices and charges. Read the description and job notes for anything that names them, and
  check the prices before approving it.

## Move an item to another customer

On the item page, **Move**. Pick the **New customer**, give an optional **Reason**, and click
**Move item**.

- Every version moves and keeps its number.
- Past orders and invoices stay with the old customer; the old customer's prices for it stop
  being used; delivery address and contact are cleared.
- Refused while the item has open orders, open jobs, open purchase order lines or stock: finish,
  cancel or transfer them first.

## Renumber an item

For when a customer's item letters change (Edit on the customer, **Item letters**) and its
existing items should match, or a number was given by mistake. Managers and admins only
(`setup.edit`).

On the item page, **Renumber**. Type the **New item number** (it starts as the current one:
change the letters, say `ZZA1000` to `ZZB1000`), give an optional **Reason**, and click
**Renumber item**. The page opens under the new number.

- Every version takes it: `ZZA1000.1` becomes `ZZB1000.1`.
- Stock, quotes, orders, jobs, purchase orders, shipments, invoices, comments and watchers all
  show the new number. Open orders, jobs and stock don't stop it.
- The old number isn't lost: the header says **Was ZZA1000**, search finds the item by it, an old
  link opens it, and History shows "Renumbered from ZZA1000 to ZZB1000". No other item can be
  given an old number.
- Refused when another item has or had the number, a part or quote has it, or its letters are
  another customer's.
- Pallet labels, job sheets and paperwork already printed keep the old number: reprint any still
  in use.
- The customer's next new item carries on from its count in its letters now (`ZZB1002` after
  `ZZB1000` and `ZZB1001`), and skips any number already taken.

## Archive and restore one item

On the item page, **Archive** → **Archive item**. It leaves the current list and can't be changed
while archived; it stays on file under **Archived** on the Items list. **Restore** (on the item
page or its quick look) brings it back. Refused while it has open orders, jobs, purchases or stock.

## Archive old items in bulk

Items list → **Archive old items**. Managers and admins only (`setup.edit`); archiving one item
at a time stays with everyone who edits items.

1. Pick **Not ordered since** (a date) and optionally a **Customer**.
2. Click **Preview**: the items created before the date and not ordered since, with status,
   created and last ordered dates. Items with open orders, open jobs or stock stay current.
3. Click **Archive n items**.

## Delete items for good

Items list → **Delete items**. For items that should never have existed (a duplicate, a test).
Managers and admins only (`setup.edit`).

1. Type the **Item numbers** (separated by spaces, commas or new lines) and click **Check**.
2. Each is marked deletable or not. Refused: anything ordered, made, bought or stocked, with a
   price list, converted from a quote, part of a kit, or touched by a price increase. Archive
   those instead.
3. Give a **Reason** and click **Delete n items**.

Every version goes. The **Deletion log** below keeps each deleted item, who deleted it, when and
why.

## Coming from the old system

Replaces Amend Specification Customer (`PCKs022`), Archive Specifications (`PCKs020`) and Delete
Specifications (`PCKs004`). The old system had no item numbers of its own to change (staff typed
them into the customer reference), so renumbering is new. The old system moved archived specs to a separate file with everyone out
of the system and kept no record; RL One archives in place, one click undoes it, and each step is
recorded.

## Related

- [Items list](items-list.md)
- [Item page](item-page.md)
