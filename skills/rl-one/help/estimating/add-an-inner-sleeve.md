---
title: Add an inner sleeve (laminated box)
summary: Turn an item into a laminated box with an inner sleeve cut to its blank and scores or to a size of its own, pick the sleeve's board and the steps that make it.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Add an inner sleeve (laminated box)

A laminated box has a sleeve glued to the back of its body. Unless it has a size of its own, it
is cut to the same blank and scores so it folds with the box: the item's blank length with its
cross scores, and as tall as its depth score. A won laminated quote whose inner piece had its own
size gives the sleeve that size, with its own scores.

## Where

On the item page, the **Lamination** panel. Needs `estimating.edit`, on the latest version while
pending or unapproved.

## Steps

1. For a sleeve the outer's size, make sure the item has its scores: mill scores including the
   depth, and cross scores that add up to the blank length (**Edit** → Blank). The panel says so
   when they are missing.
2. On **Lamination** ("Not laminated"), click **Add an inner sleeve** (**Change** once it has
   one) and tick **Laminated: an inner sleeve glued to the back of the body**.
   Tick **Two sleeves in one box** when the box is joined from two sheets: the board to order and
   the job sheet count two a box.
3. Under **Sleeve size**, leave **Its own size, not the outer's** unticked to cut it to the
   outer, or tick it and type its **Height** and **Length** in inches. A sleeve of its own size
   keeps its scores while its length stays the same; a new length leaves it unscored.
4. Pick the **Sleeve board**: a mill grade bought for the job or a stock sheet.
5. Tick the **Steps that make the sleeve** from the item's route (set the route first if it has
   none).
6. Save.

## Good to know

- The job sheet prints two pages: the outer, with the sleeve hatched on the back of its body,
  then the sleeve flat with its board and steps, drawn mirrored as it lies on the outer.
- A laminated quote converts with the sleeve already on, priced on the board the quote used.
- When the sleeve's board is a mill grade, [Board to order](../purchasing-stock/board-to-order.md)
  proposes it on its own **Inner sleeve** line (one sheet a box, two when the box has two sleeves, at the sleeve's own size when it
  has one) beside the outer's, and
  "Order the board now" on the order raises both. A sleeve on a stock sheet is cut from stock:
  the job sheet says how many fit a sheet and the sheets to pull.

## Coming from the old system

The old system had no laminated product; the floor kept laminated jobs on an Excel docket.

## Related

- [Item page](item-page.md)
- [Box sizes, blanks and scores](box-geometry.md)
