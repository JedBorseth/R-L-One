---
title: Box sizes, blanks and scores
summary: Plain-words guide to inside sizes, flute allowances, the blank, the glue tab, scores, number up, the press sheet and the order sheet, as the quote and item screens use them.
screens: []
roles: [sales, estimating, production, manager, admin]
---

# Box sizes, blanks and scores

The words the quote and item screens use for a box's sizes. All sizes are in inches. Type
`12.375` or `12 3/8`: either way it shows in decimals (12.375), here and on everything printed.
RL One keeps sizes to the sixteenth (0.0625), so 12.3 shows as 12.3125.

## Inside size: Length × Width × Depth

A box is sized by its **inside** dimensions, **L × W × D**: what has to fit in it.

- **Length**: the longer side of the opening.
- **Width**: the shorter side of the opening.
- **Depth**: top to bottom.

The board has thickness, so the panels are cut a little bigger than the inside size. Each flute
has its **allowances** (inches added to each inside dimension, per panel) and a **caliper** (its
thickness), set on Setup › Quoting rates → Flute allowances. On the quote form, each size shows
the other way round in light italic under its box as you type: the outside size when **Sizes
are** is **Inside (ID)**, the inside size when it is **Outside (OD)**.

## The blank

The **blank** is the flat piece of board one box is cut from, **blank width × blank length**.

For a regular slotted box (RSC, FEFCO 0201), laid flat:

- **Blank length** runs round the box: glue tab | Width | Length | Width | Length. The **glue
  tab** (glue flap) is the strip glued under the last panel to close the tube; it joins a width
  panel. The closing length panel is one caliper shorter so the joint sits flat.
- **Blank width** runs top to bottom: top flap | Depth | bottom flap. On an RSC each flap is half
  the box width, so the flaps meet in the middle.

Other styles differ: HSC (0200) has flaps on one end only, FOL (0203) has full-width flaps that
overlap, a sleeve has no flaps, trays, wraps and pads are flat work, and a die-cut blank comes
from the CAD drawing. The style's **Blank layout (FEFCO)** tells RL One which to use
([Styles](styles.md)).

## Scores

Scores are the fold lines pressed into the blank.

- **Mill scores** run across the blank width: on an RSC, flap, depth, flap
  (`2.125, 14.0625, 2.125`). They add up to the blank width. The quote form shows the sheet
  and its mill scores beside **Score notes**.
- **Cross scores** run along the blank length, glue flap first: the glue tab, then each panel.
  They add up to the blank length.
- **Reverse scores** are cross score lines scored from the other side of the board. You tick
  them on the item, or in the quote's **Edit scores…**; each needs a reverse scoring tool.

RL One works both out from the style, size and flute. A style with **Calculated blank, manual
scores** or **Manual blank and scores** leaves them for you to key on the item. On **Edit**, they
follow the box as you change it unless you type over them
([Item page](item-page.md#the-blank-scores-and-sheet-follow-the-box)). On a box quote,
**Edit scores…** changes them before the item exists; the item keeps them as set
([Quote editor](quote-editor.md)).

The blank's width and length are locked on both screens: **Change sheet size** unlocks them.
A size typed there is **Manual** ("Manual sheet size, calculated 22.5625 × 44.25"), keeps the
scores as they were and warns when they no longer add up to it, and **Reset to calculated**
puts the worked-out size back.

## Sheets and number up

The board is bought or taken from stock as **sheets**, sized **width × length** in inches
(`48 × 80 in`).

- **Number up** (number out): how many blanks come from one sheet, **across** the sheet width ×
  **along** its length. Board needed = quantity ÷ number up, rounded up. RL does not add overs.
- **Trim**: what is left over at the sheet's width and length edges.
- **Sheet size** (press sheet): the sheet the machine runs. **Custom sheet
  size** means it is cut to fit rather than a stock size.
- **Order sheet**: what is bought; one or more press sheets, across and along. For die-cut items
  there is also the **finished size**, the size of the die: every piece it cuts out. See
  [Die-cut sheet sizes](die-cut-sheet-sizes.md).

## Where you see them

- Quotes: the box's own rows and the facts under the prices; Sheets to order and Stock sheets on
  **Board and costing**.
- Items: the Design panel and the **Blank** section of **Edit**.
- The job sheet draws the blank with its scores.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Item page](item-page.md)
- [Flutes](flutes.md)
