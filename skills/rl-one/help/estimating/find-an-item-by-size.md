---
title: Find an item by size
summary: Search every customer's items for a box near a length, width and depth, closest first.
screens: ["/specs/by-size"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Find an item by size

Before quoting or making a new box, check whether one the same size or close is already on file,
for this customer or another. Useful for reusing a die, a design or a price.

## Where

Sales → **Items by size**. Needs `estimating.view`.

## Steps

1. Type the **Length**, **Width** and **Depth** in inches: decimals like `18.3125`, or
   fractions like `18 5/16`.
2. Optionally set the **Tolerance**: how far off the length, the width and the depth may each be, in
   inches. Left blank it is 1, so 8 × 6 × 3 finds 8 × 6.75 × 3 but not 8 × 8 × 3. Type `0` for an
   exact match, or a bigger number to see more.
3. Optionally type a **Customer code** to look at one customer, and tick **Include archived**.
4. The list fills in as you type, closest first.

| Column | What it is |
| --- | --- |
| Difference | How far the item is from your size: the length, width and depth differences added up, in inches. |
| Item | Click to open it. |
| Customer, Customer ref, Description | Whose it is and what it is. |
| Style | The style number. |
| Board | The flute and the board grade. |
| Size (L × W × D) | The item's sizes. |
| Status | Pending, Unapproved, Approved, Live or Dead. |

## Good to know

- "Enter a length, width and depth to search" until all three are filled in.
- "No items within the tolerance": widen the tolerance or drop the customer code.
- The search link keeps the sizes, so you can bookmark or share it.

## Coming from the old system

Replaces Search Specifications By Size (`PCKe027`).

## Related

- [Items list](items-list.md)
- [Quote a new box](quote-a-new-box.md)
