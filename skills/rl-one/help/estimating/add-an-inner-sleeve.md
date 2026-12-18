---
title: Add an inner sleeve (laminated box)
summary: Turn an item into a laminated box with an inner sleeve cut to its blank and scores, pick the sleeve's board and the steps that make it.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Add an inner sleeve (laminated box)

A laminated box has a sleeve glued to the back of its body, cut to the same blank and scores so
it folds with the box. The sleeve has no size of its own: it is always the item's blank length
with its cross scores, and as tall as its depth score.

## Where

On the item page, the **Lamination** panel. Needs `estimating.edit`, on the latest version while
pending or unapproved.

## Steps

1. Make sure the item has its scores: mill scores including the depth, and cross scores that
   add up to the blank length (**Edit** → Blank). The panel says so when they are missing.
2. On **Lamination** ("Not laminated"), click **Add an inner sleeve** (**Change** once it has
   one) and tick **Laminated: an inner sleeve glued to the back of the body**.
3. Pick the **Sleeve board**: a mill grade bought for the job or a stock sheet.
4. Tick the **Steps that make the sleeve** from the item's route (set the route first if it has
   none).
5. Save.

## Good to know

- The job sheet prints two pages: the outer, with the sleeve hatched on the back of its body,
  then the sleeve flat with its board and steps, drawn mirrored as it lies on the outer.
- A laminated quote converts with the sleeve already on, priced on the board the quote used.
- When the sleeve's board is a mill grade, [Board to order](../purchasing-stock/board-to-order.md)
  proposes it on its own **Inner sleeve** line (one sheet a box) beside the outer's, and
  "Order the board now" on the order raises both. A sleeve on a stock sheet is cut from stock.

## Coming from the old system

The old system had no laminated product; the floor kept laminated jobs on an Excel docket.

## Related

- [Item page](item-page.md)
- [Box sizes, blanks and scores](box-geometry.md)
