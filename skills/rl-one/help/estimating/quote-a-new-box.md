---
title: Quote a new box
summary: Start a quote, enter the box size, board and print, set the quantities and check the prices.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
words: [quote, new quote, quote a box]
---

# Quote a new box

Price a box for a customer. The prices update as you type; nothing reaches the customer until
the quote is approved (if your plant needs approval) and sent.

## Where

Sales → Quotes → **New quote**. Needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager,
Admin). The command menu (⌘K / Ctrl+K) also offers **New quote**.

## Steps

1. Pick the **Customer** (type the code or part of the name) and give a **Title** (what it is,
   e.g. "Shipper for 12 × 750 ml"). If the customer has their own name or part number for it
   (they call it "BOX32"), type it in **Customer's name for it**: it prints as "Your ref" on
   their quote and follows the item onto their acknowledgement, BOL and invoice. All three can
   wait; a quote without a customer has no item number yet (`XXX…`).
2. Pick the quote type. For a regular slotted box, **Slotted boxes**; flat pieces, **Pads**;
   cut shapes, **Die cut**; laminated boxes and sheets, **Laminated** or **Custom laminated**
   ([how](quote-a-laminated-box.md)); anything unusual, **Custom (free-form)**. The quote opens
   priced from a worked example.
3. Under **Box**, pick the **Style** and type the inside **Length**, **Width** and **Depth** in
   inches (`12.375` or `12 3/8`), and the **Glue tab** (standard 1.625"). The outside size shows
   in light italic under each one. To type outside sizes instead, set **Sizes are** to **Outside
   (OD)**: the box keeps its size, and the inside sizes show under them. Beside **Score notes**
   are the **Sheet** to order (the blank) and its **Mill scores**. To change the scores (add one,
   reorder them, tick reverse scores), click **Edit scores…**; to change the blank's width or
   length, click **Change sheet size** in the same editor
   ([Quote editor](quote-editor.md)).
4. Choose the **Board**: the **Flute** (every flute is a button in one row, single wall's such as
   B, C and E first, then double wall's such as BC: the flute you click sets the wall; a new
   board starts in C), **Grade**, **Liner** and any **Upgrades**. Leave
   **Supplier** on **Auto — preferred, or cheapest**, or pick a supplier's book. A board no book has:
   **+ Add a board that isn't listed** ([how](use-a-board-that-isnt-listed.md)).
5. Under **Making it**, tick the machines (printing shows its fields under **Printing** when Jumbo
   printing is ticked) and gluing difficulty. **More** under **Making it** shows the ones fewer jobs run on,
   such as the slitter, guillotine and stapler. Under **Extras**, tick handholes or count & band and
   add outside work, bought-in parts, glue, tape or labels. Give each ink colour a row: its name, and
   **Stock** or **Custom** ink. **Add a colour** for more.
6. In **Quantities and prices**, on the right, type the quantities the customer asked for. **Add**
   adds one, × removes one. If a quantity sits just under a cheaper board tier, the suggestion
   offers to add the quantity that reaches it.
7. Set the prices. **Gross profit, all breaks** sets every quantity; type a **Margin** to set just
   one, or type its **Price each**. Each follows the other. Under the minimum, the margin is red.
8. Untick **Send** on any quantity the customer shouldn't get.
9. Under **More**, open **Notes** for a note to the customer and **Customer's copy** for
   what else the copy says. If the customer gave requirements, put them on the **Customer
   requirements** tab.
10. **Save** (⌘S / Ctrl+S).

Then, if the Approval panel says it needs approval, **Submit for approval**
([how](approve-a-quote.md)); otherwise [print and send it](send-a-quote.md).

## Good to know

- A quote takes the number its item will have: the customer's letters and their next number
  (`ZZ1001`). Changing the customer gives it that customer's next number.
- The prices on screen are worked in your browser; on save the server runs the same sums against
  today's price books and rates, so the saved prices are the server's.
- If the board can't be priced from any book (a warning says so), add it with its price
  ([Use a board that isn't listed](use-a-board-that-isnt-listed.md)), or type a $/MSF in
  **Your $/MSF**; the price then reads "Your price" instead of "Price book".
- To cut the box from stock, set **Order as** (under **Sheets**) to **A stock sheet** and click
  **Use** on one of the sheets on hand. The **Board and costing** tab lists them too.
- **Duplicate** (⋯ menu) copies a quote, with its files, as a new quote and number, for a similar box.

## Coming from the old system

The old system priced a quotation from the spec's style formula and material price bands. RL One
prices from the board suppliers' price books and the quoting rates, as the old rl-erp quote
sheets did.

## Related

- [Quote editor](quote-editor.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Box sizes, blanks and scores](box-geometry.md)
- [Quote a laminated box or sheet](quote-a-laminated-box.md)
- [Find an item by size](find-an-item-by-size.md): check whether the customer already has it.
