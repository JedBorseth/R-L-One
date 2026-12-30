---
title: Cost an item on the quote engine
summary: Price an item made without a quote the way a quote is priced, from the board price books and quoting rates, and put the costs and prices on its breaks.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Cost an item on the quote engine

An item made without a quote has no prices until someone sets them; one made from a quote keeps the
quote's costing, to recost. **Cost it** prices it
exactly as a quote would: board from the suppliers' price books, labour from the quoting rates,
and the starting margin, so an item and a quote for the same box agree.

## Where

On the item page, the **Costing** panel → **Cost it** (or **Recost** once costed). Needs
`estimating.edit`, on the latest version while pending or unapproved. An approved or ordered item
has it (with `prices.edit`) once its size, board or anything else it was costed from changed, until
it is costed again. The panel says "Not costed
on the quote engine" or "Costed … by …".

## Steps

1. Click **Cost it**. The **Cost …** dialog opens with the quote form for the item's style (a
   slotted box, tray, pad, die cut…), filled in from the item: inside sizes, glue flap, number up
   and ordered sheet, print colours, die, the board read from its grade, machines from its
   route, and its price breaks as the quantities.
2. Read the warnings at the top: anything it could not read from the item, to set by hand.
3. Check the board (grade, liner, upgrades, supplier), print, gluing and extras. The
   item's colours come in by name, all as stock inks: set **Custom** on any that aren't. The
   prices and the cost breakdown update as you go.
4. In **Quantities and prices**, change the quantities if needed and the margin: for all breaks, or
   one quantity's.
5. Click **Apply costing**. **Start again from the design** throws your changes away and reads
   the item again.

## What applying changes

- The item's blank, scores and glue flap, from the first quantity (unless the style uses manual
  dimensions or manual scores). An approved or ordered item keeps its own.
- Each quantity becomes a price break: cost / 1,000 and price each. A pinned price stays and
  only its markup moves; a break's minimum order value stays.
- The inputs are kept with the item: **Recost** reopens them, and they travel with a new version
  or a copy.

## Items made from a quote

An item [converted from a quote](convert-a-quote.md) is costed already, from what the quote was
priced on: click **Recost** to change it. A partition, laminated, sheeter, kitted or custom item
opens as that kind of quote. Applying changes its costs and prices only; change its sizes, board
and route on the item. **Start again from the design** is offered for box items only.

## Good to know

- A style with no FEFCO layout, or with manual dimensions, is costed as a specialty manual blank
  from the item's keyed blank.
- Only route steps whose machine is named on a quoting rate row are costed; others come back as
  notes. Fix the mapping on Setup › Quoting rates.
- After a price book, rate or exchange-rate change, cost many items at once with
  [Recost items](recost-items.md).
- Costs and margins show only with `costs.view`.
- An item whose board no price book prices can't be costed: type a $/MSF for the board, or the
  cost would leave the board out.

## Coming from the old system

The old system costed a spec from board price bands, machine labour and overhead rates and a
standard markup. RL One uses the quote engine instead; Setup › Machines rates and route cost
centres don't cost items.

## Related

- [Set an item's price breaks](set-item-prices.md)
- [Quoting rates and settings](quoting-rates.md)
