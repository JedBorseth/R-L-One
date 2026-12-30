---
title: Quote hex from stock
summary: Quote pads, die cuts or a custom job in hex (honeycomb) board, cut from a hex stock sheet and priced at what that sheet cost.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote hex from stock

Hex (honeycomb, Hexacomb) isn't in the suppliers' price books. You pick the thickness and the hex
sheet in stock to cut from, and the quote is priced at what that sheet cost.

## Where

In the quote's board card, **Hex**, after the flutes. It is on **Pads**, **Die cut** and each board
line of a **Custom (free-form)** quote. Needs `estimating.edit` (Sales / CSR, Order desk, Quoting,
Manager, Admin).

## Steps

1. Start a **Pads** quote (or **Die cut**, or **Custom**) and type the size.
2. Under **Board**, click **Hex**.
3. Pick the **Hex thickness**.
4. Click **Choose a hex sheet…**. It lists the hex sheets of that thickness in stock, least trim
   first: size, how many are free, where they are, number up, **% board used** and the cost a
   sheet.
5. Click **Use** on one. The job is cut from that sheet and the price line says **stock sheet
   cost** with its part number.
6. Set the quantities and margin, and save as usual.

## Good to know

- The cost is the average of the free pallets, or the sheet cost on the stock part when the
  pallets have none. The quote keeps the cost it was given: a later change in stock doesn't move
  it. Choose the sheet again to take today's cost.
- **No cost on file: type a price**: use the sheet anyway, then type **Your $/MSF** (on a custom
  quote, **$ per sheet** or **$ per MSF**).
- Hex that isn't in stock: pick the thickness and type **Your $/MSF**.
- **Type a price instead** drops the sheet's cost. Picking another thickness drops it too: choose
  a sheet again.
- **Use corrugated board** goes back to the board you had.
- On a custom quote, check **Outs / sheet** after choosing the sheet: it is worked out only for the
  first line, once the quote has a blank (**Suggest blank**).
- Using a sheet on a quote doesn't hold it: the stock stays free until a job takes it.
- **Hex** shows only when [Board grades](board-grades.md) has a hex grade, named like
  `HEX 1.0 Kraft` (the thickness in inches).
- The customer's copy says the thickness (`1" hex`), never the cost or the part number.

## Turning the quote into an item

**Convert to order** picks the stock sheet the quote was cut from as the item's board. See
[Turn a won quote into an item and order](convert-a-quote.md).

## Coming from the old system

The old system had the hex grades but no price for them, so hex was costed by hand.

## Related

- [Quote editor](quote-editor.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Add or edit a stock part](../purchasing-stock/add-or-edit-a-stock-part.md)
