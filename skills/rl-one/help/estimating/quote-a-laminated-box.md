---
title: Quote a laminated box or sheet
summary: Price a laminated box from its outer's and inner's own sizes or by their blanks (octagons), or a laminated sheet of several layers.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote a laminated box or sheet

Two quote types laminate corrugated to corrugated:

- **Laminated**: a box with an outer piece and an inner sleeve glued to the back of it, each with
  its own size, sheet and board.
- **Custom laminated**: a flat sheet of two or more layers, all cut to one blank, each on its
  own board.

## Where

Sales → Quotes → **New quote** → **Laminated** or **Custom laminated** (under Laminated &
kitted). Needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager, Admin).

## Steps: Laminated

1. Under **Box**, type the finished box's inside **Length**, **Width** and **Depth**.
2. Under **Outer piece**, pick the **Style** and **Machine**, then type the outer's own
   **Inside length**, **Inside width** and **Inside depth**, and its **Glue tab** (standard
   1.625"). Until the outer's size is typed it is made to the box inside, and the line under
   the fields says so.
3. Under **Inner piece**, pick its **Machine** and type the inner sleeve's own **Inside
   length**, **Inside width**, **Inside depth** (the sleeve's height) and **Glue tab**. The
   inner starts at the outer's size ("the outer's size until you change it"); change any of its
   sizes and it has its own. **Same as the outer** puts it back.
   Tick **Handholes** under **Extras** when it has them: they are cut in both pieces, on the Jumbo.
4. Pick each piece's board. Type **Your $/MSF** to price a board yourself.
5. Check the **Laminating** figures: crew, rate, set-up, speed, glue and spoilage.
6. Set the quantities and prices, and **Save**.

Each piece's section shows its own sheet information under its sizes: its inside size, its
blank, and the sheet it is cut from with the number up and the sheets needed at the first
quantity. Each piece is priced, and its board worked out, from its own size. While the inner is
the outer's size, the line also says the job cuts it to the outer's blank, which is a little
bigger than the blank it is priced on: the item and the job sheet show that size.

### Quoting by the blank size (octagons)

For an octagon, or any shape the box formulas don't lay out, tick **Quote by the blank size**
under **Box**, then type the outer's **Blank width** (across the flutes) and **Blank length**
under **Outer piece**. They start from the blank the outer's style and size gave. The inner is
cut to the outer's blank until you type its own **Blank width** and **Blank length** under
**Inner piece**. The style, glue tab and inside sizes are hidden, and each piece keeps its own
board and machine. The box's inside size only describes the box (leave it 0 to describe it by
its blank). Untick it to go back to the box formulas.

## Steps: Custom laminated

1. Under **Blank**, type the **Blank width** (across the flutes) and **Blank length**. Every
   layer is cut to it.
2. Under **Layers**, give each layer its board and, if it is cut or printed first, a
   **Machine** (**None** when it is bought to size). Layer 1 is the outside: only it can be
   printed (**Jumbo printing** shows its colours).
3. **Add a layer** for each more ply, up to 8; **×** removes one (two is the least); **↑** and
   **↓** change the order.
4. Check the **Laminating** figures, set the quantities and prices, and **Save**.

## Cutting a piece from a stock sheet

Each piece (or layer) normally orders its blank to size. To cut one from stock instead:

1. In its section, under its board, click **Cut from a stock sheet…**. It lists the sheets on hand
   of that board, least trim first, with the number up and **% board used**.
2. Click **Use** on one. The section says which sheet it is cut from and the number up, which
   follows the piece's size.

**Choose another…** changes the sheet; **Order the blank instead** goes back. The other piece is
not changed. The board price still comes from the price book, on the sheet's area. Converting the
quote gives the item that stock board for the piece.

## Die cutting it

When the job is die cut after it is laminated, tick **Die cut after laminating** under **Die
cutting** (both types):

1. Pick the **Die cutter**: Rotary, Jumbo or Flatbed. Flatbed also asks how hard the **Hand
   stripping** is, 0 (none) to 4.
2. Set the **Number out** across and along. The table shows the **finished size** (the die, every
   piece it cuts out), the trim (1" to start, both sides together) and the **sheet size**. Every
   board is bought and laminated at the sheet size, then cut: 2,500 pieces at 4 out are 625 sheets
   of each board, and spoilage. See **Finished size and sheet size** in [Quote editor](quote-editor.md).
   - On a Laminated quote, tick **Quote by the blank size** first. By the inside size there is no flat
     piece to lay out, so it asks only for the **Number out on the die**, which cuts the strokes and
     not the sheets. The same goes for a piece joined from two sheets, or an inner of its own size.
   - A quote saved before keeps its price until you press **Set the sheet size and trim**.
3. Type the **Die number** if the die has one, and what a **New die (one-time)** costs. A number
   with no cost is a die they already have: no charge. Both together is a new die whose number you
   know. Tick **To be confirmed** when you don't know the cost yet.

It is cut at the cutter's double-wall speed from the Boxes card on
[Quoting rates](quoting-rates.md). Set-up, running and stripping go in the price; the die is billed
once, on a line of its own. Converting adds the die-cutting steps after laminating.

**Another process for larger quantities** runs the bigger quantities on another cutter with its own
die ([Quote editor](quote-editor.md)).

## Gluing the joint

A new Laminated quote starts with **Glue the joint** ticked, under **Gluing the joint**. Untick it for a
box sold flat; the quote then says gluing is not in the price. On Custom laminated, tick it yourself.
Pick the **Gluing difficulty**, 1 to 4. It
prices the gluer from the Boxes card on [Quoting rates](quoting-rates.md), and converting adds the
gluing step last.

## A box too big for one sheet

Tick **Joined from two sheets** on each piece (or layer) that takes two sheets. Its blank is halved,
two are bought for each box, and both joints are glued. When only one piece is in two, its two
sheets are laid on the other's one. Converting a **Laminated** quote gives the item two sleeves a
box, so Board to order buys enough.

## The customer's own board

Tick **Customer supplies the board** on a piece or layer to leave its board out of the price. The
copy says "supplied by you", and the item names no board for it.

## Good to know

- Each join between two layers is its own laminator pass with its own glue line: three layers
  are two passes, four are three. The live line under **Laminating** counts them.
- Both types take their laminating figures and margin from the **Laminated** card on
  [Quoting rates](quoting-rates.md); each quote can change them.
- Converting a won **Laminated** quote makes one item with an inner sleeve
  ([Add an inner sleeve](add-an-inner-sleeve.md)). An inner of its own size keeps that size on
  the item: the job sheet draws it and Board to order orders it at its own blank. Quoted by its
  blank, the item has the outer's blank and no scores (add them on the item), and the sleeve
  keeps the inner's blank.
- Quotes saved before the inner had its own size keep pricing the inner at the outer's size
  until you change it.
- Converting a won **Custom laminated** quote makes a kit of an item per layer, each with the
  blank, its board and any machine step; laminating is the kit's own step. When layer 1 is printed
  its item has the print colours; the other layers' items are plain.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Quote editor](quote-editor.md)
- [Convert a quote](convert-a-quote.md)
- [Add an inner sleeve](add-an-inner-sleeve.md)
