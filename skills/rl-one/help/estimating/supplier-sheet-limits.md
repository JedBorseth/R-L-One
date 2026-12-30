---
title: Supplier sheet limits
summary: Keep each board supplier's smallest and largest sheet, the order sheet size to aim for (40 x 48) and the trim a full die cut starts with; Edit item checks order sheets against them.
screens: ["/setup/sheet-limits"]
roles: [manager, admin, estimating, purchasing, readonly]
---

# Supplier sheet limits

The smallest and largest sheet each board supplier makes: **min width**, **min length**, **max
width**, **max length**, in inches. Edit item checks an item's order sheet against its board
supplier's limits, width to width and length to length, and says which limit it misses and which
suppliers can make it.

## Where

Setup → Board and styles → **Supplier sheet limits**. Needs `setup.view` to look; `setup.edit`
(Manager, Admin) to change.

## Steps

- **Add a supplier**: press **Add supplier**, choose the supplier, type its four limits, press
  **Add supplier**. Sizes can be typed as `22.5` or `22 1/2`.
- **Change a limit**: press **Edit** on its row (or click the row), change any number, press
  **Save**.
- **Take a supplier off**: press **Remove**, then **Remove limits**. Its sheets are no longer checked.
- **Order sheet to aim for** and **die trim**: press **Change** on the box above the table.
  - **Target width** and **length** (40 × 48 to start): Edit item suggests how many press sheets
    to put on one order sheet, aiming for this size or the other way round (48 × 40).
  - **Full die cut trim** (1" to start): the trim each way a full die cut starts with.

## Good to know

- Each row and the target show who changed them last, and when.
- A change applies from then on, to new quotes, items and orders. Purchase orders already sent
  keep the sheet they were sent with.
- Width runs across the flutes' way, length along: a sheet is never turned round to fit a limit.
- The list starts empty: add each board supplier you buy sheets from.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Related

- [Die-cut sheet sizes](die-cut-sheet-sizes.md)
- [Suppliers](../purchasing-stock/suppliers.md)
