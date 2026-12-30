---
title: Quote a roll
summary: Price rolls sold by the roll (single face, kraft paper, bubble, chipboard, liner) from the supplier's price by the roll, inch of width, MSF or ton, in CA$ or US$, with shipping in, and order them as a bought-in item.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote a roll

For a roll sold as a roll: single face, kraft paper, bubble, chipboard, liner. RL buys it in finished
and sells it on. For sheets cut from a roll, use **Sheeter & laminating** instead.

## Where

Sales → Quotes → **New quote** → **Rolls** (under Partitions & sheets). Changing a quote needs
`estimating.edit`.

## Steps

1. Under **Roll**, click one of the rolls listed to fill in its size, weight and price, or type the
   **Material**, **Width** and **Length** yourself.
2. **Weight per MSF**, or **Weight of a roll**, is only needed when the supplier charges by the ton.
   A weight typed for a roll is used instead of the one worked out.
3. Under **Supplier's price**, pick the **Supplier**. Picking one sets the **Currency** to what they
   bill in. For somebody who isn't on file pick **Not on file: type the name**.
4. **Priced by**: **Roll**, **Inch of width**, **MSF** or **Ton**, then type the price. By the inch,
   type the price for the length you are quoting: $1.50 an inch on a 48 in roll is $72.00 a roll.
5. **Shipping it in, per order**: what it costs to get the order here, if the supplier charges it. It
   is shared by the rolls ordered, so one roll carries all of it and twelve a twelfth each.
6. Set the quantities and the **Margin, all breaks** on the right, or a margin or price for each.
7. Save, send and convert it like any other quote.

US$ prices are converted at the quote's own buying rate. The line under the prices says what a roll
costs before shipping, its MSF and its weight.

## When it is won

**Convert to order** makes a **bought-in** item: **Supply** is **Buy it in, receive into stock** or
**Buy it in, the supplier ships it**. The order raises no job; its line waits under
[Bought-in order lines](../purchasing-stock/order-bought-in-and-kit-parts.md) on Purchasing → Board
to order. With **receive into stock**, a supplier on file and a price in
the currency they bill in, the line already has the supplier and their price. Otherwise they are in
the item's internal notes, and the buyer picks them.

## Good to know

- It can't be sent until the supplier's price is typed: a new quote has none, unless Quoting rates
  lists a roll.
- The list comes from Setup › Quoting rates, on the **Sheeter & laminating · Rolls** card:
  **Rolls sold by the roll**, then the
  **Reference prices** sheets are cut from, which are by the ton. **Default margin, rolls** and the
  quantities a new quote starts with are there too ([Quoting rates](quoting-rates.md)).
- A printed roll: say how many colours under **Ink colours**. It prints on the customer's copy but adds
  nothing to the price; add the cost under **Extras** and the plates under **Tooling**.
- **Pieces per pallet** (More › **Pallets and freight**) is rolls per pallet here.
- Rolls are priced by quantity only, not by total square feet.
- A roll of chipboard we already have in [Roll stock](../purchasing-stock/roll-stock.md) isn't taken
  off by the order: adjust the stock when it goes.

## Coming from the old system

New in RL One: rolls were priced by hand before.

## Related

- [Quote editor](quote-editor.md)
- [Convert a quote](convert-a-quote.md)
- [Quoting rates](quoting-rates.md)
