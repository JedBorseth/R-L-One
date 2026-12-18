---
title: Quote a laminated box or sheet
summary: Price a laminated box from its outer's size or by its blank (octagons), or a laminated sheet of several layers.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote a laminated box or sheet

Two quote types laminate corrugated to corrugated:

- **Laminated**: a box with an outer piece and an inner sleeve glued to the back of it, each on
  its own board.
- **Custom laminated**: a flat sheet of two or more layers, all cut to one blank, each on its
  own board.

## Where

Sales → Quotes → **New quote** → **Laminated** or **Custom laminated** (under Laminated &
kitted). Needs `estimating.edit` (Sales / CSR, Quoting, Manager, Admin).

## Steps: Laminated

1. Under **Box**, type the finished box's inside **Length**, **Width** and **Depth**.
2. Under **Outer piece**, pick the **Style** and **Machine**, then type the outer's own
   **Inside length**, **Inside width** and **Inside depth**, and its **Glue tab** (standard
   1.625"). Until the outer's size is typed it is made to the box inside, and the line under
   the fields says so.
3. Pick each piece's board. Type **Your $/MSF** to price a board yourself.
4. Check the **Laminating** figures: crew, rate, set-up, speed, glue and spoilage.
5. Set the quantities and prices, and **Save**.

### Quoting by the blank size (octagons)

For an octagon, or any shape the box formulas don't lay out, tick **Quote by the blank size**
under **Box** and type the **Blank width** (across the flutes) and **Blank length**. They
start from the blank the outer's style and size gave. Both pieces are then cut to that blank;
the style, glue tab and the outer's inside size are hidden, and each piece keeps its own board
and machine. The box's inside size only describes the box (leave it 0 to describe it by its
blank). Untick it to go back to the box formulas.

## Steps: Custom laminated

1. Under **Blank**, type the **Blank width** (across the flutes) and **Blank length**. Every
   layer is cut to it.
2. Under **Layers**, give each layer its board and, if it is cut or printed first, a
   **Machine** (**None** when it is bought to size). Layer 1 is the outside: only it can be
   printed (**Jumbo printing** shows its colours).
3. **Add a layer** for each more ply, up to 8; **×** removes one (two is the least); **↑** and
   **↓** change the order.
4. Check the **Laminating** figures, set the quantities and prices, and **Save**.

## Good to know

- Each join between two layers is its own laminator pass with its own glue line: three layers
  are two passes, four are three. The live line under **Laminating** counts them.
- Both types take their laminating figures and margin from the **Laminated** card on
  [Quoting rates](quoting-rates.md); each quote can change them.
- Converting a won **Laminated** quote makes one item with an inner sleeve
  ([Add an inner sleeve](add-an-inner-sleeve.md)). Quoted by its blank, the item has that blank
  and no scores: add them on the item before the job sheet can draw the sleeve.
- Converting a won **Custom laminated** quote makes a kit of an item per layer, each with the
  blank, its board and any machine step; laminating is the kit's own step.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Quote editor](quote-editor.md)
- [Convert a quote](convert-a-quote.md)
- [Add an inner sleeve](add-an-inner-sleeve.md)
