---
title: Find an item by size
summary: Search every customer's items, and quotes not yet made into items, for a box near a length, width and depth, closest first.
screens: ["/specs/by-size"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Find an item by size

Before quoting or making a new box, check whether one the same size or close is already on file,
for this customer or another, as an item or as a quote that never became one. Useful for reusing
a die, a design or a price.

## Where

Sales → **Items**, then the **By size** tab. Needs `estimating.view`. The quotes under the items
need `quotes.view`: Sales / CSR, Order desk, Quoting, Production / Planning, Purchasing, Accounts
and Read-only see the items only.

## Steps

1. Type the **Length**, **Width** and **Depth** in inches: decimals like `18.3125`, or
   fractions like `18 5/16`.
2. Optionally set the **Tolerance**: how far off the length, the width and the depth may each be, in
   inches. Left blank it is 1, so 8 × 6 × 3 finds 8 × 6.75 × 3 but not 8 × 8 × 3. Type `0` for an
   exact match, or a bigger number to see more.
3. Optionally choose a **Customer** by name to look at one customer, pick a **Style** to
   see only items of that style, and tick **Include archived** to see archived items too.
4. Two lists fill in as you type, each closest first: **Items**, then **Quotes not yet made into
   items**.

### Items

| Column | What it is |
| --- | --- |
| Difference | How far the item is from your size: the length, width and depth differences added up, in inches. |
| Item | Click to open it. |
| Customer, Customer ref, Description | Whose it is and what it is. |
| Style | The style number. |
| Board | The flute and the board grade. |
| Size (L × W × D) | The item's sizes. |
| Status | Pending, Unapproved, Approved, Live or Dead. |
| Alt ref | The item's alternate reference. An item made from a quote says which quote. |
| Stock | Finished stock on hand, over every version of the item. A dash when there is none. |
| Created | The day the item was first entered. |

### Quotes not yet made into items

A quote shows here until it is made into an item; after that the item is in the list above.
Draft, sent, won and lost quotes all show, so a box quoted last year and never ordered is still
found. A quote that was requoted shows once, as its newest version.

| Column | What it is |
| --- | --- |
| Difference | As for items. |
| Quote | The quote number. Click to open it. |
| Customer, Your ref | Whose it is and what the customer calls it. A quote can have no customer yet. |
| Title | The quote's title. |
| Description | What the quote worked out: the style, the size and the board. |
| Type | The kind of quote: slotted box, pad, die cut, partition and so on. |
| Size (L × W × D) | The inside size the quote was priced at. A pad, a flat die-cut and a sheet have depth 0; a pad quoted as a partition keeps the height typed on it. |
| Status | Draft, Sent, Won or Lost. |
| Quote date | The date on the quote. |

On a narrow screen each table leaves out some columns (Customer ref, Alt ref, Stock and
Created on items; Your ref, Description, Type and Quote date on quotes); the note under it shows them again.

## Good to know

- The [quote editor](quote-editor.md) looks for you: it names the items already made in the size
  you are quoting, with a link here.
- ⌘K finds an item by its exact size too (`18 x 12 x 10`). This screen is for sizes near it.

- "Enter a length, width and depth to search" until all three are filled in.
- "No items within the tolerance" or "No quotes within the tolerance": widen the tolerance or
  drop the customer.
- A quote with no size is never listed: a kitting quote, a laminated sheet, or a box quote with no
  length and width typed yet. A sheet quote is found by its sheet's length and width with depth 0.
- A quote typed by its outside size is found by its inside size, the size its item will have.
- Quotes made before this search existed are found by the size typed on them. For a box typed by
  its outside size that is bigger than its inside size: two board thicknesses in length and
  width and up to six in depth, so widen the tolerance to find a thick double-wall box. Saving a
  draft, or requoting a sent quote, stores the inside size.
- With a **Style** picked, only items are listed: a quote has no item style until it is made into an
  item.
- The search link keeps the sizes, so you can bookmark or share it.

## Coming from the old system

Replaces Search Specifications By Size (`PCKe027`). There a quote was a spec, so one list held
both; here quotes have their own list under the items.

## Related

- [Items list](items-list.md)
- [Quote a new box](quote-a-new-box.md)
