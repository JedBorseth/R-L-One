---
title: Copy, move, archive or delete items
summary: Copy an item for the same or another customer, move it to another customer, archive one or many old items, restore them, or delete unused items for good.
screens: ["/specs/$specNo", "/specs"]
roles: [estimating, sales, manager, admin]
---

# Copy, move, archive or delete items

Housekeeping on items. Every copy, move, archive and restore is written to the item's
**History** tab with who did it and why. All need `estimating.edit`.

## Copy an item

On the item page, **Copy**. Pick the **Customer** (the same or another) and click **Copy item**.
The copy gets a new item number and starts **Pending**, with this version's design, route, price
breaks and charges. Customer prices, stock and orders stay with the original. For another
customer the delivery address and contact are left blank.

## Move an item to another customer

On the item page, **Move**. Pick the **New customer**, give an optional **Reason**, and click
**Move item**.

- Every version moves and keeps its number.
- Past orders and invoices stay with the old customer; the old customer's prices for it stop
  being used; delivery address and contact are cleared.
- Refused while the item has open orders, open jobs, open purchase order lines or stock: finish,
  cancel or transfer them first.

## Archive and restore one item

On the item page, **Archive** → **Archive item**. It leaves the current list and can't be changed
while archived; it stays on file under **Archived** on the Items list. **Restore** (on the item
page or its quick look) brings it back. Refused while it has open orders, jobs, purchases or stock.

## Archive old items in bulk

Items list → **Archive old items**.

1. Pick **Not ordered since** (a date) and optionally a **Customer**.
2. Click **Preview**: the items created before the date and not ordered since, with status,
   created and last ordered dates. Items with open orders, open jobs or stock stay current.
3. Click **Archive n items**.

## Delete items for good

Items list → **Delete items**. For items that should never have existed (a duplicate, a test).

1. Type the **Item numbers** (separated by spaces, commas or new lines) and click **Check**.
2. Each is marked deletable or not. Refused: anything ordered, made, bought or stocked, with a
   price list, converted from a quote, part of a kit, or touched by a price increase. Archive
   those instead.
3. Give a **Reason** and click **Delete n items**.

Every version goes. The **Deletion log** below keeps each deleted item, who deleted it, when and
why.

## Coming from the old system

Replaces Amend Specification Customer (`PCKs022`), Archive Specifications (`PCKs020`) and Delete
Specifications (`PCKs004`). The old system moved archived specs to a separate file with everyone out
of the system and kept no record; RL One archives in place, one click undoes it, and each step is
recorded.

## Related

- [Items list](items-list.md)
- [Item page](item-page.md)
