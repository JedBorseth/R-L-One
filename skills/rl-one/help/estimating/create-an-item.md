---
title: Create an item
summary: Make a new item without a quote, then add its board, route and prices and approve it.
screens: ["/specs", "/specs/$specNo"]
roles: [sales, estimating, manager, admin]
---

# Create an item

Most items come from a won quote ([Convert a quote](convert-a-quote.md)). Create one directly
when there is no quote: a repeat design the customer sends, a bought-in product, a quick copy of
something you already make.

## Where

Sales → Items → **New item**. Needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager,
Admin).

## Steps

1. Click **New item**.
2. Pick the **Customer**, write a **Description** ("RSC shipper, 1 colour") and **Customer's
   name for it** (their part number or name, e.g. BOX32) if they have one. It shows as
   "Customer ref" on our screens and prints as "Your ref" on their paperwork.
3. Pick the **Style and flute** (or "No style yet"). A style brings its standard route.
4. Type the **Length (in)**, **Width (in)** and **Depth (in)**: the box's inside sizes.
5. Click **Create item**. The item opens, **Pending**, with the next item number for that customer.
6. Click **Edit** and fill in what the factory needs: board (**Board from** a mill grade or a
   stock sheet), print, packing (quantity per pallet), notes.
7. Set its prices: **Cost it** on the Costing panel to price it like a quote
   ([Cost an item](cost-an-item.md)), or type the breaks yourself ([Set
   prices](set-item-prices.md)).
8. Check the route ([Set an item's route](set-an-item-route.md)).
9. Work through **Before approval** and [approve it](approve-an-item.md).

## Good to know

- Sizes are kept to 1/16 of an inch. A size that isn't near one is asked about: 9.03 says "enter 9 or
  9.0625". Enter both the length and the width, or neither.
- With a style that has a FEFCO layout, RL One works out the blank and scores from the size and
  the flute's allowances, the glue flap from the flute, and copies the style's route steps whose
  conditions the design meets. A style with manual dimensions leaves the blank for you to key.
- Something similar already on file? **Copy** it instead ([Copy, move,
  archive](copy-move-archive-items.md)), or search [by size](find-an-item-by-size.md) first.
- An item you buy in rather than make: tick **Bought in** under Supply in the design form; it
  gets no board or route.

## Coming from the old system

Replaces adding a spec in Specifications (`PCKt001`). Styles follow FEFCO rather than
the old system's style formulas.

## Related

- [Item page](item-page.md)
- [Box sizes, blanks and scores](box-geometry.md)
