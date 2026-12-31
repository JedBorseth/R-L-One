---
title: Use a board that isn't listed
summary: Quote an unusual board (say 93 ECT) that no price book has, with the price the supplier gave you, without leaving the quote; keep it to that quote or add it to the board list for everyone.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Use a board that isn't listed

When the customer needs a board the price books don't have, add it from the quote. The quote
stays open and nothing you typed is lost.

## Where

In the quote's board card, **+ Add a board that isn't listed**. It is there on every quote type
with a board: boxes, pads, die cut, corrugated partitions, laminated boxes and custom quotes.
Needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager, Admin).

## Steps

1. Click **+ Add a board that isn't listed**.
2. Type the **ECT** and pick the **Wall**, **Flute** and **Liner**.
3. Pick the **Supplier**. The list shows who has a board price list or a grade on the board list; for anyone else click **Not
   there? Show every supplier on file**. One that isn't in RL One: **Not on file: type the name**.
4. Type the **Price per MSF** the supplier gave, in CA$ or US$. Picking US$ gives a box for
   each: type in either. It is the whole price: include any
   upgrades and set-up.
5. **Good until** is optional: the last day the price holds.
   **+ Linerboard combination** (optional) records what the mill makes it from: each liner and
   medium, its weight and paper, and the flutes ([Linerboard combination](linerboard-combination.md)).
6. Choose who it is for:
   - **Use it on this quote only**: the usual choice.
   - **Also add it to the board list for everyone**: every quote can pick it, and items and
     purchase orders can use it. Only staff who keep the board prices see this choice
     (`rates.edit`: Quoting, Manager, Admin).
7. Click **Use this board**. The quote prices with it. Save the quote as usual.

## Good to know

- The quote shows **custom board, price typed** beside the price. The customer's copy shows the
  board (`BC flute 93 ECT DW`), never the supplier or its price.
- **Change board** opens it again. **Remove, pick a listed board** goes back to the price books.
- If a price book already has the board, the window says who lists it and at what price: **Pick
  the listed board** uses that instead. A supplier's board can't be added to the list twice.
- After the **Good until** date the quote shows a warning to check the price with the supplier.
  You can still send it.
- **Requote** and **Duplicate** keep the board, its price and its linerboard combination. The
  quote's board card shows the combination; **Remove** takes it off.
- While a quote is on such a board, **Your $/MSF** is hidden: the board has its own price.
- Adding for everyone makes three things at once: the grade on [Board grades](board-grades.md),
  the supplier's price there, and a line in the supplier's [price book](board-price-books.md)
  (a new book if the supplier has none).

## Turning the quote into an item

The factory has to buy the board, so it needs to be on the board list by then. If it isn't,
**Convert to order** says no board matches and offers **Add it to the board list**, filled in from
the quote (Quoting, Manager, Admin). Anyone can pick another board there instead. See [Turn a won
quote into an item and order](convert-a-quote.md).

## Coming from the old system

In the old system you stopped the quote, created the material and its supplier price, and came
back. Here you type it once on the quote.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Quote editor](quote-editor.md)
- [Add a board grade](add-a-board-grade.md)
