---
title: Quote editor
summary: The quote screen: the inputs, quantities and prices side by side, setting a margin or a price, which prices are sent, the cost breakdown and board prices, documents, requirements, comments, history and every action.
screens: ["/quotes/new", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Quote editor

One quote, priced live as you type. The engine for its quote type works out board, labour and
price at each quantity; saving stores the server's own run of the same sums.

## Where

Sales → Quotes → click a quote, or **New quote**. Needs `quotes.view` to open; changing it
needs `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager, Admin).

## New quote

**New quote** asks for **Customer**, **Title: what is it?** and **Customer's name for it** (all
optional, you can fill them in later), then a card per quote type, grouped: Boxes (Slotted boxes, Pads, Trays, 5-panel
wraps, Specialty boxes), Die cut, Partitions & sheets (Partitions, Sheeter & laminating),
Laminated & kitted (Laminated, Custom laminated, Kitted) and Other (Custom (free-form)). Picking a card creates the
draft from a worked example and opens it.

## The header

The quote number, the customer (a link to their page), its status (click it to [change it](change-a-quotes-status.md)), "Expired" with the
date once past its validity, the **Win chance** picker (draft and sent quotes), and "Unsaved
changes" while there are some. It stays in view as you scroll; on a narrow screen so does a strip
of the prices (needs `prices.view`): press one to go to where prices are set.

**Recent quotes** (the up and down arrows beside the quote number) lists the last few other quotes
you opened on this computer, to go straight to one. It appears once you have opened a second quote.

Buttons, each only when it applies and your role allows it:

| Button | Does |
| --- | --- |
| **Save** (⌘S / Ctrl+S) | Saves. Reads "Saved" when nothing has changed. **Discard** drops unsaved changes. |
| **Send 4 prices** | Records the send ([Send a quote](send-a-quote.md)). It counts the quantities ticked to send. Drafts only. |
| **Convert to order** | Makes the item, and optionally the order ([Convert](convert-a-quote.md)). |
| **Apply to item …** | In place of Convert to order, on a quote that rebuilds an old item ([Rebuild](rebuild-an-item.md)). |
| The status (**Draft ▾**, **Approved ▾**, **Sent ▾**…) | Every change the quote can take: convert, approve, sent, won, lost, or undo one ([Change a quote's status](change-a-quotes-status.md)). |
| **Requote** | New version of a sent, won or lost quote ([Requote](requote.md)). |
| **Print** | The [customer's copy](quote-customers-copy.md). Needs `prices.view`. |
| **⋯** More actions | **Duplicate** (a copy as a new quote and number, at the quoting settings' exchange rates; its prices are worked out afresh, so typed prices stay on the original; **Duplicate at this quote's exchange rates** keeps the quote's own, offered when they differ; the files come with it; **Duplicate for another customer** asks which, and leaves behind what is the first customer's: our ref and their name for it, contact, ship-to, attention, note, special instructions, approver, notes, requirements, own terms, ordering, pallet price and files; **Duplicate for quote request 12**, on a quote that answers a [quote request](../sales/quote-requests.md), makes the copy another answer to it), **Change quote type** (a Custom draft: [below](#change-a-custom-quote-to-its-right-type)), **Log another send** (sent quotes), **Submit for approval** (a draft that needs no approval, such as an approver's own: [holds it until it is approved](approve-a-quote.md#submit-a-quote-that-needs-no-approval)), **Ask a supplier for prices** ([Supplier quote requests](../purchasing-stock/supplier-quote-requests.md)), **Delete draft** (a draft never sent or converted; can't be undone). |

Send, Convert to order and Print are greyed with a tooltip while the quote needs approval
("Needs approval first") or was converted by AI and not checked.

**‹ 3 of 57 ›** beside the quote number goes to the previous or next quote in the quotes list as
you last had it, with its tab, search, filters and sort
([Lists and tables](../general/lists-and-tables.md)).

## The tabs

Under the header and any banners: **Quote**, **Board and costing**, **Parts**, **Documents**,
**Samples**, **Customer requirements**, **Comments** and **History**. A tab with something in it is tinted and shows how
much. Moving between tabs keeps your unsaved changes; **Save** works on any of them.

## Quote tab: the inputs

On the left, in labelled rows. A "?" beside a row's name explains it.

- **Job**: Customer, Contact (picked for you when the customer has only one), **Customer's name for it**, Title and **Ship to** (one of the
  customer's delivery addresses, each listed with its street and town, which the field shows too once chosen; **No default delivery address** when the customer has none marked; needs `contacts.view`). **Customer's name for it** is what the
  customer calls the item, their part number or name (BOX32). It prints as "Your ref" on their
  copy, shows as "Customer ref" in the quotes list, finds the quote in search, and becomes the
  item's customer ref when the quote is converted.
- **The quote type's rows**: for a slotted box, **Box** (Style, Length, Width and Depth in
  inches, typed `12.375` or `12 3/8`, with each size the other way round in light italic under
  it; Glue tab; **Sizes are** Inside (ID) or Outside (OD); **Score notes**; and the sheet to
  order with its mill scores and **Edit scores…**), **Board**, **Printing**, **Making
  it** (machines, gluing difficulty; point at one to see its cost) and **Sheets** (what is
  ordered, Overs, and the stock sheet small runs are cut from; see **Order as** below). Other types have their own. See
  [Box sizes, blanks and scores](box-geometry.md).
- **Edit scores…** (slotted boxes, trays and wraps): opens the same score editor as Edit item,
  starting from the scores worked out from the sizes. The blank is drawn to scale; each **Mill
  scores** and **Cross scores** row can be changed, deleted or dragged into order, **Add score**
  adds one, and the running total says whether they add up to the blank width or length. Tick
  **Reverse scores** for cross score lines scored from the other side, and type **Score notes**
  for the sheet supplier and the job. **Save scores** keeps them on the quote: the mill scores
  line shows them with **Set by hand**, and the sheet order and the item the quote becomes get
  them. Scores saved the same as the worked-out ones (and no reverse scores) follow the sizes
  again. A size change keeps scores set by hand and warns when they no longer add up to the
  blank; **Use worked-out scores** (in the editor or beside the line) goes back to the ones
  worked out from the sizes.
- **Change sheet size** (in the same editor): the **Blank width** and **Blank length** are
  locked so nobody changes them by accident. Click **Change sheet size** to type a new width
  and/or length; the drawing redraws to scale, the totals check the scores against the new
  size, and a warning says when they no longer add up ("Mill scores total 22.5625″, blank
  width is now 23″"). Edit the scores to suit, or leave them. **Save scores** keeps the size on
  the quote: beside the sheet line it shows **Manual sheet size, calculated 22.5625 × 44.25**,
  and the sheet order, board, costs, pallet, job notes and the item the quote becomes all use
  it (the item's blank opens as **Manual**). A size the same as the worked-out one follows the
  sizes again. **Reset to calculated** (in the editor or beside the line) goes back to the
  worked-out size. The quote's **History** records who changed the size and when.
- **Partition** (partitions): **Cells**, **Length**, **Width** (the box's inside length and
  width), **Height** (the partition's) and **Metric (mm)**, on one line; it wraps on a narrow
  screen. Ticking **Metric (mm)** converts the three sizes to millimetres (14.1875" becomes
  360.4 mm), and unticking converts them back to inches. The customer's copy and the job sheet then
  give the millimetres, the copy with the inches beside them. Under it: sq ft per partition, the cells and their size, and the rule inches.
- **Air cells at the ends** / **at the sides** (partitions): narrow empty cells along the box wall,
  so the product doesn't touch the box. Ends add two short pieces, sides two long ones; **Air cell
  width** starts at the one on Quoting rates.
- **Customer supplies the material** (partitions): the price is labour only, the full price less
  the material. The costing table shows the labour-only price on every partition.
- **Also price it unassembled** (or **assembled**; partitions): the customer's copy gives both
  prices for each quantity, or only one of them (**Prices on the copy**, under **Customer's copy**).
  Converting asks which one the customer took, so there is no need to requote.
- **Cutting** (partitions): every partition is one item with one price, its long and short
  pieces tracked underneath. **Cut**: **Slotted** (no trim, on the slotter) or **Die cut** (on the
  die cutter, with **Trim (both sides together)**, 1" to start: a 20 × 25 die runs on a
  21 × 26 sheet). **Pieces**: **Pieces together** (every piece from one sheet, or one die making
  whole partitions) or **Pieces separately** (a sheet, or a die, for each piece). A new quote
  starts on chipboard, die cut, pieces together; switching **Material** to corrugated makes it
  slotted, and back to chipboard die cut. Die cut
  separately shows **Number out on the die** for each piece (blank = worked out; they don't have
  to match) and a second one-time charge, **New die, short pieces**; the die cutter's set-up
  counts once a die. Board is priced on the whole sheets (or chipboard roll footage) the job
  uses. Stock sheets add 5% spoilage to the sheets to order (not the price); custom sheets and
  rolls add none. Chipboard is never custom board: it takes the roll width and length with the
  least waste. A quote saved before shows **Quote it slotted or die cut**: it keeps its prices
  until you press it.
- **Lay out** (partitions saved before Cutting): **Whole partitions on one sheet** cuts every piece of a
  partition from the same sheet, so the sheet carries whole partitions and the order is
  partitions ÷ partitions a sheet. The sheet is cut in strips as wide as the partition is high,
  each with pieces end to end: a 12 × 10 × 10, 12 cell partition is 4 rows of 2 long + 3 short
  pieces on a 40 × 54 custom sheet, 4 up. The form draws the sheet and says how many sheets the
  first quantity takes. A custom sheet takes the least trim (then the most partitions); a stock
  sheet the most partitions on it; chipboard the least trim off the rolls. Type **Partitions a
  sheet** to set the number up yourself (blank is worked out; **Use the worked-out number** goes
  back); a warning says when that
  many don't fit. **Each piece on its own sheet** is the older layout. Pieces together lay out
  the same way under **Cutting**, and **Partitions a sheet** (**Partitions a die** when die cut)
  works as here. Every partition converts to one item, never a kit.
- **Finished size and sheet size** (every die cut quote: Die cut, laminated quotes die cut after
  laminating, and Custom in the **Die-cut** style): one table, with the sheet drawn beside it.
  - **One piece**: the finished piece, flat. A mailer or roll-over tray works it out from its
    inside sizes.
  - **Number out**: how many the die cuts at a time, across the width × along the length. A new
    quote starts at 1.
  - **Finished size**: the size of the die, every piece it cuts out. Type over it when the pieces
    nest; **Use …** goes back to the worked-out size.
  - **+ Trim**: filled in at 1", both sides together (Quoting rates holds the amount). Type more or
    less.
  - **= Sheet size**: what you buy, trim included. Type it and the trim follows. It can't be
    smaller than the finished size.
  - **Pieces turned on the sheet** lays them the other way. On a stock sheet, **Cut the most that
    fit** sets the number out, and the trim is what the die leaves of the sheet.
  - A die cut quote saved before keeps its sheet and price until you change it; **Add 1" trim**
    adds the trim. One with a sheet set by hand has **Work it out from the die**. A Custom quote
    with a typed sheet has **Work them out from the die**, and **Type them instead** goes back.
- **Made from** (pads): **Board**, or **Roll stock** for pads cut off a roll, sheeted or die cut
  ([how](quote-a-pad-from-a-roll.md)).
- **Cut from** (pads, die cut and corrugated partitions): **Custom sheet** (a sheet ordered to
  fit: pads take no trim, a die cut its own; on pads and die cut it adds the custom sheet one-time charge from
  Quoting rates), **Stock sheet** (the layout and its trim on a stock size), or **By hand** (pads:
  type the sheet and number up; partitions say **Type in sheets to order**). New pads and die cut
  start on **Custom sheet**. Clicking **Stock sheet** opens **Choose a stock sheet**: the stock
  sheets on hand of the quote's board, least trim first, each with its number up, trim and **%
  board used**. **Use** cuts the job from that sheet; **Type a size instead** closes it and keeps
  the stock size typed beside **Cut from**. **Choose from stock…** opens it again. When the other
  sheet is cheaper it shows under **Another way to make it**.
- **Order as** (slotted boxes, trays, wraps and specialty, under **Sheets**): **The blank, 1 up**,
  **A stock sheet**, or **Another size / number up** (type both). **A stock sheet** opens **Choose
  a stock sheet**, the same list as above; **Use** cuts the job from that sheet. The number up is
  worked out from the blank and follows the sizes; under it is the trim and **% board used**.
  **Choose from stock…** opens the list again. The board price still comes from the price book.
- **Choose from stock…** (custom quotes, on a board line priced from **Price books**): the same
  list; **Use** fills in the sheet size. Check **Outs / sheet** after: it is worked out only for
  the first line, once the quote has a blank (**Suggest blank**). An RSC, HSC, FOL or tray blank keeps
  its direction, width across the sheet, so a box's flutes run up its sides. Other styles, and a die-cut
  job, may be turned to get more out.
- **Suggest blank** (custom quotes: RSC, HSC, FOL and tray) works out the blank from the inside size and
  the flute, and **Order sheets to this size** or **Cut from the … sheet** puts it on the quote. Change
  the size, style or flute afterwards and the quote keeps that blank and its sheet, because the price was
  given on them, and a warning gives both sizes. **Take the new blank** changes the blank, and the sheet
  or the outs with it; the price follows. Converting asks about it too.
- **Operations** (custom quotes): one row a step. **Work centre** lists every machine: the Custom
  rates' work centres, then the Boxes rates' machines (AOpack, Guillotine, Jumbo, Sheeter,
  Laminator…) at the same rates, then any other active machine in Setup › Machines. One marked
  **no rate yet** can be picked, but its step adds nothing to the price: the row and the warnings
  say so, and where to enter its rate ([Quoting rates](quoting-rates.md)). When the quote is won
  each step goes on the item's route on that machine.
- **Ink colours** (custom, partition and sheeter quotes, and pads on roll stock): pick how many colours in **Printed** and name each. They print on the
  customer's copy and go on the item, but add nothing to the price. On a custom quote, cost the
  printing as an operation, the ink as an extra and the plates as tooling; on a partition or
  sheeter quote, add the printing under **Extras** and the plates under **Tooling**.
  **Die number**, under **Tooling & freight** (beside the die on a die cut partition), names the
  die, new or existing.
- **Die number** and **New die (one-time)** (die cut, laminated and partition quotes, and each
  break's own process): fill in either or both. A number with no cost is a die they already have,
  at no charge. A number with a cost (or **To be confirmed**) is a new die whose number you know
  already: it is billed, the number goes on the item, and the die goes on Tooling to order when the
  quote is converted. As you type the number the dies on file are offered with their size and number
  out, and under the box is what is on file for the one you picked, or that there is none.
- **Extras** (the same on every quote type, under the type's own rows): what else goes in the price
  each.
  - Tick **Handholes** or **Count & band**: both are priced from Quoting rates (point at one to see
    its rate). Handholes go on the item. On slotted boxes, trays, wraps and specialty boxes they are
    cut on the Jumbo's run, so tick **Jumbo plain** or **Jumbo printing** first. A laminated box has
    them cut in each piece. On a die cut quote, tick them only when the die doesn't cut them. An
    older Custom quote may say "noted, not priced": untick and tick again to price them.
  - Or press **Add an extra**, pick one and type its cost: **Outside work** (a coating, a finish), **Bought-in part** (a
    handle), **Hot-melt glue**, **Tape**, **Ink** or **Printed label**. Say whether the cost is for
    **a piece** or **an order**. **With margin** adds each quantity's margin to it; **At cost**
    passes it on as it is. Each line can also name its **Supplier**, be in **US$** (converted at the
    quote's US$ buying rate), add **Shipping, an order** (spread over the quantity) and take **Its
    own margin**. **Outside work** also says which
    **step** of the job it is (read from its name: "Litho print" is Printing), or **No step, only a job
    note** for freight and the like; its supplier is picked from those who do outwork, or typed. The cost breakdown lists it; the customer sees one price each, and the line's name
    only when **On the customer's copy** is ticked ("Includes: Wax coating"). What is billed once
    goes under **Tooling**.
  - An older Custom quote with extras of its own shows them as **Cost lines**, and an older Kitted
    one as **Other costs**. Add new ones under **Extras**. On a Custom quote, extras count
    towards the minimum order charge: it is the least the order is billed, not an amount added.
- **Another process for larger quantities** (die cut, die cut partitions, and laminated quotes die
  cut after laminating): short runs stay on the cutter you picked, and larger ones run on another.
  Type **From quantity**, what it **Runs on**, its **Stripping**, **Number out** and its own die. Up
  to three. Each die is billed only on an order at its quantities, and the item takes the route of
  the quantity ordered.
- **Price the colours, ink and plates** (specialty boxes): prices the printing as on a slotted box.
  New specialty quotes have it; an older one keeps its price until you click it.
- **Print colours** (when **Jumbo printing** is ticked, a die cut is **Printed on the** rotary or
  Jumbo, or a laminated box's outer is on Jumbo printing): a row per colour.
  - Type its name (`Black`, `PMS 186 red`). Your stock inks are suggested as you type; they are
    the **Stock inks** list on Setup → Code tables. A colour can stay unnamed.
  - **Ink** is **Stock** (kept in bulk) or **Custom** (mixed or bought for the job). Beside it is
    what that adds: "Nothing extra", or the custom ink set-up from Quoting rates (needs
    `costs.view`; just "Custom ink" while no charge is set).
  - The square is a guide to the colour, not a match to the ink. It follows a plain colour word
    in the name; "?" means it has none. Click it to pick a colour. Changing the name drops a picked
    colour.
  - **Add a colour** adds a row, up to 6 (4 on a laminated box); **×** removes one. The number of
    rows is the number of colours priced.
  - **Ink coverage** and **Plates (one-time)** are under the list. Plates are billed once; tick
    **To be confirmed** when their cost isn't known yet, and the quote prints that instead. Custom
    ink is spread over the run and shows as **Custom ink set-up** in the price table.
  - The names print on the customer's copy ("2 colours: Black, PMS 186 red") and go to the item
    and its job sheet. The customer never sees which inks are custom. An older quote shows as many
    unnamed colours as it was priced with; its prices don't change.
- **Board**: Flute, Grade, Liner, Supplier (**Auto — preferred, or cheapest** starts at the grade's [preferred supplier](board-grades.md#preferred-suppliers) for this customer, sheet and MSF, and says when another is cheaper; with none it picks the cheapest price
  book that makes it) and Upgrades. A long note from the price list is cut to one line under the
  board's price: hover it, or press its arrow, for the rest. **+ Add a board that isn't listed**, above Grade, takes one the
  price books don't have ([how](use-a-board-that-isnt-listed.md)). There is no single wall /
  double wall switch: every flute the price books list is a button in one row, single-wall
  flutes (B, C, E, F…) first, then double-wall ones (BC, EB…), and clicking a flute picks its
  wall too (hover a flute to see which). The **Grade** list then shows that wall's grades; a
  grade both walls sell stays picked. When the other wall doesn't sell the grade, it changes, and a line
  under the board says from what to what and what that does to the board's price; going back to the
  first wall gives the grade back. This is the same on every quote type with a board:
  boxes, partitions, sheets, laminated (outer and inner), custom and kitting. A board always
  has a flute: a new board starts in C. A quote saved without a flute opens showing its wall's
  default (C, or BC for double wall), kept once you change the board. Any flute of the wall takes the book's wall price, plus the book's flute upcharge if it
  has one. **Your $/MSF** prices the board
  yourself when no book can. The supplier's name in the price line under the board opens its
  [price book](board-price-books.md) in a new tab, at the grade that priced it (needs
  `costs.view`); so do the names under Board prices. Chipboard partitions, sheeter quotes and pads on roll stock link to
  Quoting rates and Roll grades instead. Pads, die cut and custom quotes also have **Hex**, after the flutes
  ([how](quote-hex-board.md)).
  - **Upgrades** lists every upgrade the price books offer for the board, with its price. The
    most-used ones come first, in bold, under **Common upgrades**: WRA, 33# medium, 35# white top
    and 56# white top, each only when a book offers it for this grade. The rest follow as before
    (by supplier, then each supplier's own options) and don't repeat them. Pick one to add it; it
    shows as a chip with its price, and **×** on the chip takes it off.
  - **Liner upgrades** a supplier prices per liner (a kraft liner 35K → 42K, say) ask on the chip
    which liners: **One liner**, **Outside liner**, **Inside liner** or **Both liners** (double wall
    has a centre one too). Both costs twice one, and the price line shows it: "both liners
    (2 × …)", with the board's make-up under it. The chip offers only the liners the grade has for
    it: with a white outside liner that is the inside one. If you change the liner or grade and
    an upgrade no longer fits, it is lowered to the liners left or taken off, and a message under
    the chips says so. Add a second upgrade to put a different one on the other liner. Leave **One
    liner** only when it doesn't matter which: the board order can't tell the mill the side.
  - A **35# or 56# white top** turns the Liner to White and prices that weight's white top. A white
    top adder counts as a weight when its name says it ("#35" or "35#", set on the book's Adders
    tab). Changing the Liner afterwards drops the weight.
  - **Customer's board** (box types; **Customer supplies the board** on each laminated piece or layer): the
    board is left out of the price, the copy says "supplied by you" and the item names no board.
  - **Two sheets** (slotted and specialty boxes; **Joined from two sheets** on each laminated piece or
    layer): for a box too big for one sheet. The price takes two blanks a box and two joints to
    glue, and the item orders two.
  - **Small runs**: under 5 MSF the supplier's own small-order price and set-up charge are used when
    its price book has them. When it doesn't, the 5 MSF price plus the percentage on Quoting rates
    is. A charge for a small sheet is part of the $/MSF, and named beside it. A $/MSF you type is used
    as typed. **Small-run board price** in the costing table says which.
- **More**: parts most quotes leave alone. Click one to open it.
  - **Pallets and freight** on a partition: assembled partitions fold flat and go on the pallet
    in bundles. **Bundle qty** is a list: pick **5**, **10**, **15**, **20** or **25**. It
    starts at Quoting rates' **Partitions in a bundle** (15 to start). The card gives the
    answer, as on a box quote: "1,950 per pallet (130 bundles of 15)". Click **How** beside it for the working (bundles a layer × layers on
    the pallet) and how big a collapsed partition and a bundle are. A top view of a layer and
    the pallets each quantity takes show under it. **Qty per pallet**, **Max
    stack**, **Pallet W** and **Pallet L** work as on a box quote. Shipped knocked down (Assembly
    unticked), nothing is worked out: type the quantity per pallet. The pallet charge and the
    converted item use the quantity per pallet.
  - **Pallets and freight** (box types): Truck freight, quantity per pallet (blank = worked out),
    bundle quantity, this job's pallet and stack height, and a picture of one layer.
    - The pallet card gives the quantity per pallet as an answer: "450 per pallet (30 bundles of
      15)". Click **How** beside it for the sums behind it (per layer × layers, and the rounding
      to whole bundles). Under it: how the piece ships and sits on the pallet, the truck, and
      how many pallets and trucks each quantity takes.
    - **Bundle qty**: how many go in a bundle. Click **15** or **25**, type another number, or
      **None** for not bundled. Blank takes the default on Quoting rates: boxes (shipped knocked
      down) are not bundled until you pick, and flat work (pads, sheets, trays, wraps, die-cut
      blanks) is bundled in 25s.
    - With a bundle quantity, the worked-out quantity per pallet rounds **down** to whole
      bundles: 612 in bundles of 25 is 600, 24 bundles. The pallet card shows the rounded number
      and the bundles (the full count is under **How**), and the pallets per quantity and per
      truck use the rounded number.
    - A quantity per pallet you type is kept as typed. If it isn't whole bundles, the form says
      so.
    - When the quote becomes an item, the item is marked bundled with the same bundle quantity.
  - **Tooling**: tick **New die needed** and **New print plate needed** (with the plate
    **Colours**, separated by commas) when the job needs tooling bought. They are saved at once,
    even on a sent quote. Pricing a die or plates (or ticking them **To be confirmed**) ticks them for
    you, and taking the price off unticks them; change either tick if it's wrong. When the quote is converted, each tick goes on
    [Tooling to order](../purchasing-stock/tooling-to-order.md) for purchasing, with the die or
    plate charge the quote bills. Below them (not on a custom quote, which has its own tooling
    list): charges billed once that the quote has no field for. Add **Cutting die**,
    **Printing plates** or **Tooling**, type its amount, or tick **To be confirmed**.
    The list beside each plate, die or tooling charge says what it is: **New**, **Estimated**,
    **On file**, **Already paid**, **Customer supplies it**, **Shared cost** (type the customer's share)
    or **One-time**. It prints beside the charge on the customer's copy. On file, already paid and
    customer supplied are never charged. A requote or duplicate of an item that has been ordered
    starts its tooling at **Already paid**, with the order's number; set it back to **New** when the
    job needs another.
  - **Items and parts in one kit** (Kitted): add each item or bought-in part that goes in the kit and
    how many. A piece that isn't an item yet goes in with **+ Add quoted part**: pick the quote it is
    priced on. **Cost each** fills in from the item's costing at each quantity of kits, the part's quote, or what the part cost in stock; type over it if you
    know better. One typed cost is used at every quantity, and the quote says so: **Type a cost for each
    quantity** gives each its own. The kit is priced at its parts plus the **Labour** and other costs, and the parts
    become the kit's components when it is converted.
  - **Pallets and freight** (laminated, sheeter, kitted and custom quotes): **Pieces per pallet**. It says how many
    pallets each quantity takes and what a price per pallet comes to, and goes on
    the item for pallet tickets and Pallets to order. It doesn't change the price each.
  - **Freight from the rate card**, under **Pallets and freight** on every quote type once
    [Freight setup](../despatch-finance/freight-setup.md) has a zone with rates. Pick the **Freight
    zone** (**Use this zone** takes the one the ship-to is in) and the **Freight service**. Each
    quantity's pallets give its freight and a delivered price; the price each never changes. Tick
    **Show delivered price** to print it. Freight you type on the quote is used instead. The quote
    keeps the rates it was given: **Use today's rates** takes newer ones.
  - **Freight is part of the quote**: its total at each quantity shows under the prices, to the
    approver, and on the customer's copy and email. Converting bills it on the order unless you untick it.
  - **Customer's copy**: Quote date, Valid for, Price per, Show delivered price, **Minimum order**,
    **Lead time**, **How often they order**, the terms for this quote, Our
    ref, Join, Printed, Attention and notes
    ([Customer's copy](quote-customers-copy.md)).
  - **Notes**: for the customer (on the quote), and internal (never shown to the customer).

## Change a Custom quote to its right type

A tray, box, pad or die-cut job quoted as **Custom (free-form)** can be moved to its own type, so it
is priced from sizes and shows under that type. Drafts only; needs `estimating.edit` (Sales / CSR,
Order desk, Quoting, Manager, Admin).

1. Save the quote, then **⋯** More actions → **Change quote type**.
2. **Move to** starts on **What its style says**: a Tray goes to Trays, RSC, HSC and FOL to Slotted
   boxes, a Pad to Pads, Die-cut to Die cut. One with a die or a die-cutting step goes to Die cut.
   For any other style, or a telescopic box or tray (two pieces), pick the type.
3. Read **What changes**. **Does not carry across** names everything the new type has no place for,
   such as a second board line or a step on a machine it does not run. **Check after** names what the
   quote never said, such as which board or machine, and what became of the sheet: one that was only the
   blank's size becomes the new type's own, and a bigger one stays, with fewer out if it gives fewer.
4. Click **Change type**, then check the board, machines and sizes on the new form.

The number, customer, title, notes, files, comments and History stay. **Prices somebody typed stay
to the cent**; worked-out ones are worked out again, and the dialog shows them before and after.
If the quote was approved, it may need approving again. History keeps what did not carry across.
It can't be changed back: **Duplicate** the quote first if you want to keep the Custom one.

To move many at once, tick them on the [quotes list](quotes-list.md#move-custom-quotes-to-their-type).

## Quote tab: quantities and prices

On the right, always in view. One row per quantity:

- **Send**: ticked quantities go to the customer. The others stay on the quote for you, for
  approval and for converting, but not on the customer's copy or in the sent log.
- **Quantity**: type over it, **Add** one, or **×** to remove one. Every type can price by total
  square feet instead (**Sq ft**): it starts at the company's bands from Quoting rates (5, 10, 25, 50
  and 100 MSF, and a small run), and each quantity is rounded up to reach its band. Laminated and
  custom quotes use the board the job takes most of. A kitted quote needs **Board in one kit**.
- **Cost** needs `costs.view` and **Margin** `margins.view`: Sales / CSR see margins, not costs.
  **Margin** and **Price each** are two ways to set the
  same thing:
  - type a margin and the price follows. It is the quantity's gross profit, from 0 to 95%.
  - type a price and the margin follows. The calculated price shows under it; the arrow beside it
    goes back to it, and so does typing a margin.
  - A price somebody typed says **typed** under it (**as last sent** when a requote carried it over).
    It never changes by itself. When the size, board, quantity or a rate changes after it, it turns
    amber and says **old**: click **Recalculate** for the calculated price, or **Keep the price** if
    it is still right. A price whose quantity you typed over says which quantity it was typed for.
  - **no cost** instead of a margin means nothing is costed at that quantity yet: add the board,
    labour or bought-in cost. It can still be saved and submitted for approval.
  - When something typed in a box can't be read as a number, **Save** doesn't go ahead: it goes to
    that box, and a message at the foot of the screen names it and says why. So do Ctrl+S, sending,
    printing and converting. What you typed counts as an unsaved change and stays in the box, in red,
    if you look at another tab and come back; **Discard** puts the number back.
  - The margin shown is always the real one. When something is added after the gross profit
    (printing adds a share of the material, for one), what you set shows under it: "set at 30%".
  - Enter goes to the next row down, Tab along the row. Escape puts back the price the box had when
    you clicked into it.
  - Prices and costs each are always to 3 decimals ($1.379, $13.120); totals are to the cent. When a
    minimum order sets the total, click into the price to see its fourth decimal.
- **$/h** under a cost is what that quantity earns an hour: the price less board and what is bought
  in, over the labour hours, set-up included. It needs `costs.view`.
- For a customer in US dollars, **Price each** has a box in each currency, CA$ first and US$ beside
  it. Type in either one and the other follows; both are to 3 decimals. The totals are under them. The US$ total is the US$ price, to 3 decimals, times the quantity, as on the customer's copy
  and the order. A quantity billed at the minimum order value is the other way round: its US$ total
  is the minimum in US dollars, however little that is each.
- **Board price** under the rows is the board's price per MSF. When the quantities buy at different
  prices it is **Board $/MSF**, a line for each supplier's price list, with the quantities each
  price is for: a bigger run can buy its board at a cheaper tier. Point at a price for its tier, or
  press **Compare**. **Freight** is said once when it is the same for every quantity. The line
  beside the board picker says how much board (MSF) its price is for: the first quantity's.
- **Target $ an hour**, beside the margin for all breaks, prices every quantity to earn that much
  an hour instead of by its margin. The margins follow. Clear it to go back to margins.
- The margin **for all breaks** is under the rows (a markup on sheeter quotes). Changing it clears
  each quantity's own margin, not typed prices. Margins under the minimum are red.
- **Each pallet** is what a pallet costs the customer, charged per pallet: one of the prices on
  Quoting rates (**Standard 40 × 48 $12.00**, Oversize…), **Free**, **Custom pallet** or **No
  pallet charge**. Every new quote, of every type, starts at the default: the standard 40 × 48
  pallet at $12, which prints on the quote.
  - No charge for this customer: pick **No pallet charge** (nothing about pallets prints) or
    **Free** ("Pallets included" prints).
  - A bigger pallet: pick **Custom pallet** and type its size (e.g. 48 × 48) and price.
  - It is charged on its own: never in the price each, the margin or the total. **Pallet charge**
    below names the pallet and says how many pallets each quantity takes and what they come to
    (on laminated, sheeter, kitted and custom quotes, once **Pieces per pallet** is typed under
    More › **Pallets and freight**). The price goes to the item when the quote is
    converted. A quote made before the standard keeps the pallet charge it had. Needs
    `prices.view`.
- **US$ buying rate** and **US$ selling divisor**: the quote's own exchange rates (see
  [Exchange rates](#exchange-rates)). Need `prices.view`.
- **Die cut, and nothing says what the die costs**: the quote is die cut on a die, and no cost, die
  number or answer says who pays for it. Type the die's cost, tick **To be confirmed**, or say it is
  on file. On a custom quote, add the die under Tooling or type its number. Every type that uses a
  die says this, and **Convert to order** says it again.
- **No board price** under a quantity: no price book prices the board there, so its cost leaves the
  board out. It can't be sent, marked won or converted until you type **Your $/MSF** (or pick a
  board a book sells). A chipboard partition with no chipboard price, and a sheeter quote or a pad on
  roll stock with no cost per ton or weight, are the same: type the price.

A box says so when it can't have what you typed: half a box in a quantity, or a margin over 95%.
What you typed stays, the prices stay as they were, and **Save** stops until you correct it.

**1,000 costs more in total than 1,100** under a quantity: a larger run costs the customer less,
because of a small-run or board price step. The line says which, and **Add 1,100** puts that quantity
on the quote.

**Check the prices**, in amber under the rows, names old typed prices, a bigger quantity that costs
more each than a smaller one, and quantities with no cost. The same box shows when you send the
quote, submit or approve it, mark it won or convert it. It warns; it doesn't stop you.

Below them: warnings, the worst first. When there are several, each is cut to one line: point at it
or press its arrow to read it all, or open **Board and costing**. Then **Items of this size
exist** when any customer has an item with the same length, width and depth, this customer's first (open one, or **See same size items** for them all:
it may only need ordering again); the blank, the sheet to order, the board's price (**Compare** opens every
supplier's), **Machine limits** (whether the blank fits the machines ticked, or which were not checked
because [Setup › Machines](../production/machines.md) has no sheet limits for them), the pallet, the
freight, what is billed once (plates, dies) and the terms, with **Edit** where they
can change; a quantity worth adding when one sits just under a cheaper board tier (on laminated
and custom quotes it names the piece, layer or line that reaches it); and **Another
way to make it** when it is cheaper (**Use** switches to it).

## Exchange rates

Under the prices, each quote shows the two exchange rates it is priced with:

- **US$ buying rate**: CA$ per US$ for board from a US$ price book. A higher rate makes US$
  board dearer, and the prices follow as you type.
- **US$ selling divisor**: the customer's US$ price is the CA$ price ÷ this, on the customer's
  copy (**Show US$ prices**).

A new quote starts with the rates on [Quoting rates](quoting-rates.md) and keeps them: opening,
printing or sending the quote later gives the same numbers even after those rates, or the Bank
of Canada's, have changed. Type either to change it for this quote only, then **Save**. A rate
that isn't the quoting settings' says **Changed from Setup's** with the settings' rate beside it;
**Use Setup's** takes that rate again. Changing a rate after approval needs approving again, like
any price change. Once sent, the rates stay as sent; a [requote](requote.md) or **Duplicate**
starts from the quoting settings' rates unless you keep the quote's. A quote made before quotes
kept their rates follows the quoting settings until you type one.

## Board and costing tab

- **Cost breakdown**: every cost behind each price. Look here; set prices on the Quote tab.
  **Material** is the board, plus the waste Quoting rates allow, the board supplier's set-up and a
  custom sheet's set-up; the "Of that" lines under it say how much each one is. A laminated quote
  has them for each piece or layer.
- **Sheets to order**: what the board order would be. Never on the customer's copy.
- **Stock sheets** (box types, corrugated partitions): full stock sheets of matching board with free
  stock, each with its number up, trim and **% board used**; **Use** cuts the job from one.
- **Board prices** (every type that buys corrugated board: one panel for a box or a corrugated
  partition, one for each piece, layer or board line of a laminated or custom quote; needs `prices.view` and `costs.view`):
  every supplier's price for this board by tier, which tier each quantity lands in, breaks worth
  ordering a few more sheets for, and an upgrades table by supplier. **Use** switches supplier;
  **Add** puts an upgrade on the board. Tick **Add the supplier's insert charge** when this order
  will pay one: the price book's % of the board's cost, or its minimum if that is more, once an
  order, as its own row in the cost breakdown. It starts off, each board has its own tick, and it
  shows only when a supplier of the board lists the charge.

## The other tabs

- **Parts**: quote this item together with others ([Multi-part quotes](multi-part-quotes.md)).
- **Samples**: samples asked for from the quote, before or after it has an item
  ([Request a sample](request-a-sample.md#from-a-quote-with-no-item-yet)).
- **Documents**: drawings, artwork, the customer's email. Drop files on it or **Upload files**.
  An old quote read by an AI also has **Original quote** here
  ([Check an AI-converted quote](check-an-ai-conversion.md)).
- **Customer requirements**: what the customer needs, for whoever approves and makes it. It becomes
  the item's special requirements on convert.
- **Comments**: the conversation about the quote; type @ to mention someone. **Watch**, beside the
  tabs, tells you of new comments and of the quote being approved, sent, won or lost
  ([Comments, @mentions and notifications](../general/comments-and-notifications.md)).
- **History**: what happened to the quote, the **Sent log**, **Versions** (when there are requotes),
  an old quote's **Price history** and every change, with who and when.

## Banners

- **Approval** panel when the quote needs approval ([Approve a quote](approve-a-quote.md)).
- **Converted by AI, not checked yet** ([Check an AI conversion](check-an-ai-conversion.md)).
- "Sent … and kept as the customer got it": a sent quote is locked except internal notes and
  requirements. Requote to change it.
- "Price increase since this quote: +x%" with **Requote with the increase**. An old quote read in
  from its letter shows it as a draft too, without the button: re-date or convert it with the
  increase instead.
- "Won …, waiting to be converted to an item and order", with **Not won yet**
  ([Mark a quote won](mark-a-quote-won.md)).
- On a part of a multi-part quote, which part it is and the others.
- "Replaced by quote …" on an older version; "Converted to item … with order …" once converted.
- "Someone else saved this quote while you were editing: they changed the …": your changes stay.
  **Add their changes to mine** puts the two together; **Drop mine and load theirs** takes theirs
  instead. If they moved it to another type, **Load it** is the only choice.
- "These are the prices as saved. At today's costs …": a board price or a rate has changed since
  the quote was saved. Nothing changes by itself: **Price at today's costs** works it out again.

## Good to know

- Prices need `prices.view`; margins also need `margins.view`, and costs and Board prices
  `costs.view`.
- A price book's $0 is read as no price: Auto never picks a $0 grade, white top or upgrade, and
  an upgrade listed only at $0 (or with no price) can't be priced. An upgrade a book sells both
  per MSF and per 1000 lineal feet is costed per MSF.
- A custom quote's margin can't go below 0% or above 95%.
- Saving asks **Is that right?** about a typed price more than 10 times what the quote works out at
  (not on a Custom quote, whose costs are often only partly in), a
  price break over $250,000, a charge over $25,000 or overs above 50%
  ([what it asks about](../sales/enter-a-sales-order.md#is-that-right)). A quantity over 10,000,000, a
  price over $1,000,000 or overs over 100% are refused at the box. On a partition quote the overs are
  called spoilage, as its box is.
- A number a sheet (number out, number up, partitions a sheet, outs) above what the sheet can hold
  says so under its box: "The layout fits 3 a sheet". Saving asks **Is that right?**, and so does
  converting, because the job would run short of sheets. Kept, the sheets to order follow your number.
  Some of the pieces may be turned to fit more. A Custom quote counts the blank its box size makes now;
  with style Custom there is none, and nothing is asked. Its **Cut from the … sheet** and **Choose from
  stock…** keep every box's blank the same way round, for the flute, so they can fill in fewer than you may type. A die that fits
  its sheet may hold more, because shaped pieces nest: it asks only when they come to more than twice
  the sheet.
- Leaving with unsaved changes asks whether to save first. **New quote** asks too, once you have
  typed a title or a customer's name for it, or picked a customer.
- Giving a draft to another customer clears the old one's contact, **Customer's name for it**,
  attention, ship-to and own terms. The notes stay: read them before you send it.
- Turn on **Compact view** (click your name) to see a whole box quote without scrolling.
- The address keeps the open tab, so a link or a reload comes back to it.

## Related

- [Quote a new box](quote-a-new-box.md)
- [Use a board that isn't listed](use-a-board-that-isnt-listed.md)
- [Quote hex from stock](quote-hex-board.md)
- [Quote a pad from a roll](quote-a-pad-from-a-roll.md)
- [Quotes list](quotes-list.md)
- [Quoting rates and settings](quoting-rates.md)
