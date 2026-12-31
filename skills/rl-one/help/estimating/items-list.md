---
title: Items list
summary: Every item (box design) on file with its size, board, stock and status; filter, quick-look and open one.
screens: ["/specs"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Items list

Every item on file: each customer's box designs with their size, board, route and price
breaks. Use it to find an item, check what is waiting for approval, or start a new one.

## Where

Sales → **Items**. Needs `estimating.view` (every role but Driver and Outside
designer).

## What it shows

Tabs **Current** and **Archived**, and ticks: **With stock only** (items with finished stock
on hand), **AI, not checked**, and **No original quote** (items from the old quotes
with no copy of their old quote yet; shown to staff who see prices and contact details).

| Column | What it is |
| --- | --- |
| Item | The item number (`ZZ1001`), latest version. |
| Customer | Name and code. |
| Customer ref | What the customer calls the item (BOX32). |
| Description | What the item is. |
| Style | The style number. |
| Board | The flute and the board grade. |
| Size (L × W × D) | Inside sizes in inches. |
| Blank (L × W) | Shown when you come from **Items to approve**. |
| Stock | Finished stock on hand. |
| Status | Pending, Unapproved, Approved, Live or Dead. |
| Potential / yr | The estimated yearly value (needs `prices.view`). |
| Created | When the item was made. |

A narrower screen leaves out **Created** and **Potential / yr** first, then **Customer ref** and
**Style**; **View** brings them back.

Search with **Search items, customers, customer refs…**: item number, customer, customer ref
(what the customer calls it), die number, the old old-system number. Filter by status from the Status column.

An old quote nobody has made an item of yet isn't here: it is on the
[Quotes list](quotes-list.md). When a search finds no item, **Look for it in quotes** runs the
same search there.

Click a row for a **quick look** on the right: size, facts, price breaks (quantity breaks
without `prices.view`), route and versions, with **Open full item**. The arrows at its top step to
the previous and next item in the list.

You can also act on the item there, with the same buttons as its page and the same rules on who
sees them: **Approve** ([Approve an item](approve-an-item.md)), **Change status**, **New
version**, **New order**, **Mark checked** on one AI read from a file, and **Restore** on an
archived one.

## Buttons

- **New item** ([Create an item](create-an-item.md)). Needs `estimating.edit`.
- **Archive old items** and **Delete items** ([Copy, move, archive or delete
  items](copy-move-archive-items.md)). Need `estimating.edit`.

## Good to know

- The coloured dots after an item number are its [item flags](item-flags.md) (Box, Pad, Die Cut…); hover over one for its name.
- The dashboard's **Items to approve** card opens this list filtered to Pending and Unapproved,
  with the blank size shown: the approval queue.
- Shop floor staff see items but no prices.
- A size typed in the search finds the items of exactly that size: `12 x 10 x 8`, `12x10x8` or
  `12 10 8`. For sizes near it use the [By size](find-an-item-by-size.md) tab at the top, or, when
  nothing matches, **Look for sizes close to it**.

## Coming from the old system

Replaces Specifications (`PCKt001`) and Archived Specifications. Items brought from the old system
keep the number staff gave them; the old spec number is searchable and shows on the item.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
