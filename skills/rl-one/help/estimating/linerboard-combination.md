---
title: Linerboard combination
summary: Tell the mill exactly what a board is made of (each liner and medium, its weight and paper, and the flutes), once on the board grade or on one item for a special board; every board purchase order, the job sheet and the item print it.
screens: ["/setup/materials", "/specs/$specNo", "/quotes/$quoteNo"]
roles: [estimating, purchasing, production, manager, admin]
---

# Linerboard combination

A grade name like `ECT 61 BC` doesn't tell the mill what to make a special board from. The
**linerboard combination** does: the outside liner, each medium and liner in between, and the
inside liner, each with its weight and paper, the medium's flute, and a line of free text.
RL One prints it on every board purchase order for the board, beside the grade and sheet size,
so the mill gets the exact combination every time, and on the job sheet so production can check
the board that comes in.

## Where it lives

- **On the board grade** (Setup → Board and styles → **Board grades**, edit the grade): every item on the grade
  shares it. Enter it here when the grade always has the same make-up. Needs `rates.edit`.
- **On one item** (the item's **Edit** → **Board** → **Linerboard combination** → **This item's
  own, for a special board**): for a special board on that item only. It wins over the grade's.
- **On a quote**, in **+ Add a board that isn't listed** → **+ Linerboard combination**: it stays
  with the quote, its requotes and copies, and goes to the item when the quote is converted.

## Filling it in

1. Pick the **Wall**: single (outside liner, medium, inside liner), double (adds a centre liner
   and a second medium) or triple.
2. For each ply type the **Weight (lb)** per 1000 ft² and pick the **Paper**: Kraft, White,
   Mottled white, Coated white, Wet-strength, Recycled, Semi-chem or Other.
3. For each medium type its **Flute** (B, C, E, ...).
4. Anything the rows can't say goes in the box under them (wax, a mill code, or the whole
   make-up as free text, `56-23-56 BC`). Leave rows blank when you only have free text.
5. Save. Leaving every row and the box empty saves no combination.

It prints on one line, outside first: `56 lb white / 23 lb semi-chem medium, B flute / 35 lb kraft
/ 23 lb semi-chem medium, C flute / 56 lb kraft · board combo based on sample`.

## Where it shows

- **Board purchase orders**: under each board line, whichever way the PO was raised: [Board to
  order](../purchasing-stock/board-to-order.md), a board decision's **Raise board PO**, or a
  board PO entered by hand. A line for a job prints the job item's own combination if it has one
  for that grade, otherwise the grade's. A line for stock prints the grade's.
- **The job sheet**: in the Board box, as **Combination**.
- **The item page**: under Board, marked "(this item's own)" or "(from the board grade)".
- **Setup → Board grades**: the **Linerboard combination** column.

## Good to know

- An item's own combination goes with every new version, copy, requote and reorder of the item.
  Changing it on an ordered item is a change to what is made, so it asks for a reason
  ([Change an approved item](change-an-approved-item.md)).
- Changing a grade's combination changes it for every item on the grade that has none of its own,
  on POs printed from then on.
- Adding a board from a quote to the board list gives a new grade the quote's combination, and
  an existing grade without one. A grade that already has a different one keeps it; the item then
  carries the quote's as its own.
- When the outside liner's paper is white, mottled white or coated, the job sheet's **Liner** says
  so, even when the grade's name doesn't.
- A laminated box's inner sleeve prints its own grade's combination; the item's own is for the
  outer board.

## Coming from the old system

The old system keeps a board make-up (liners, mediums and flutes) on the material; RL One keeps it
on the board grade too, and also lets one item carry its own instead of writing it in the
description or notes.

## Related

- [Board grades and supplier prices](board-grades.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Item page](item-page.md)
- [Print job sheets](../production/print-job-sheets.md)
- [Print board orders](../purchasing-stock/print-board-orders.md)
