---
title: Item page
summary: One item: its design, price breaks, quoted price history, route, costing, tooling, stock, samples, documents, versions and history, and the actions on it.
screens: ["/specs/$specNo"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# Item page

Everything about one item (what the old system called a specification): the design the factory
makes, the prices it sells at, and the record of every order and change.

## Where

Sales → Items → click an item → **Open full item**, or any link to an item number. Needs
`estimating.view`. Changes need `estimating.edit` (Sales / CSR, Order desk, Quoting, Manager,
Admin).

## The header

The item number with version (`ZZ1001.1`) and status, the description, **Customer ref** (what
the customer calls it, BOX32) when it has one, the customer, the old
old-system number if it came from there, "From quote …" if it was converted from a quote, and
**Go to latest (ZZ1001.2)** when you are looking at an older version. Beside the status are the item's
[item flags](item-flags.md) by name; **Flags** (needs `estimating.edit`) adds or takes off flags
of the item's own. An amber note under it names what the item lacks (a blank, a board, a route):
see [Complete an item with something missing](complete-an-old-item.md).

| Button | When | Does |
| --- | --- | --- |
| **‹ 3 of 57 ›** | You had the Items list open | The previous or next one in the list you came from ([Lists and tables](../general/lists-and-tables.md)). |
| **Approve** | Pending or unapproved; needs `quotes.approve` | [Approve an item](approve-an-item.md). |
| **New version** | Approved or live | [Change an approved item](change-an-approved-item.md). |
| **Change status** | Latest version | Mark unapproved, Back to pending, Back to unapproved, Mark dead (lost), Revive as pending, as the status allows. |
| **Edit** | Pending or unapproved latest version; any version not archived with `prices.edit` | The design form (below). Also on the **Design** panel. |
| **Rebuild from quote** / **Continue rebuild** | Made here and not archived; needs `estimating.edit` | [Rebuild an old item](rebuild-an-item.md). |
| **New order** | Approved or live, needs `orders.edit` | Opens a new sales order for this item. |
| **Copy**, **Move**, **Archive** / **Restore** | | [Copy, move, archive or delete](copy-move-archive-items.md). |

Under the header are the item's tabs: **Details**, **Order history**, **Jobs**, **Samples**,
**Documents**, **Comments**, **History** and **Notes**. A tab with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md).

## Details

- **Design**: the size (L × W × D in inches, and the blank), style, board, joint, closure, glue
  flap, die, print, pallet, bundles, hand holes, packing, classification, price unit, deliver to,
  contact, customer ref, alt ref and supply. **Price per pallet** (`prices.view`) is what each
  pallet costs the customer, charged beside the goods; **Edit** changes it at any status
  (`prices.edit`: Order desk, Quoting, Manager, Admin). 0 is free; blank is no pallet charge. New
  orders take it; orders already entered keep theirs. New versions and copies keep it.
- **Price breaks** (Quantity breaks without `prices.view`): quantity, cost / 1,000 and markup
  (cost with `costs.view`; Sales / CSR see the markup without it), price, minimum order. A pin marks a fixed price a recost keeps.
  For a customer billed in US dollars the price shows twice, in CAD and in USD
  ([below](#price-breaks-for-a-us-dollar-customer)).
  **Edit** and **Minimums**, at any status ([Set prices](set-item-prices.md)). **Print prices** makes
  the approved prices into a quotation for the customer ([Print an item's prices](print-item-prices.md)). Under it, the last order and any
  price increases since.
- **Price history** (only when the item has one): the prices the item was given at on each
  date and quantity, newest first, with the price per unit (a USD price with its CAD figure beside it), the
  increase applied that day, and where it came from: a quote sent from RL One, a customer price
  increase (its price letter) once it takes effect, or RL's old Excel quote letters. Nobody types
  them in. Undoing an increase takes its prices out again. Above it, **Last priced** gives the latest date and the customer's price increases
  that have taken effect since, compounded, and each quantity's price with them added, e.g.
  "Last priced 1 Nov 2026 · 2 increases since (+8.2%) → $19.226 ea at 50", or "no increase
  since". Use it to tell a customer what an old quote is worth today. Without `prices.view` it
  shows the dates, quantities and sources only.
- **Ordering**: the item's **Minimum order**, **Lead time** (working days) and **How often they
  order**, from its quote or typed with **Edit** (`estimating.edit`). Every version has the same.
  Order entry shows them.
- **Kit components** ([Make an item a kit](make-a-kit.md)).
- **Open orders still on an older version** (only when there are any): open order lines, and
  their jobs, on an earlier version than the item's latest approved or live one. **Switch** on a
  line opens the switch dialog; **Switch all that can** switches every line whose job hasn't
  started, each keeping its price. A lock says why a line stays. See
  [Change an order line's item or version](../sales/change-a-line-item.md).
- **Before approval**: the readiness checklist, while the item can still change.
- **Potential value**: estimated value of the item's business a year (`prices.view` to see,
  `sales.edit` or `prices.edit` to set: Sales / CSR, Order desk, Quoting, Accounts, Manager,
  Admin).
- **Customs**: the item's HS code and country of origin (a two-letter code), printed on the
  commercial invoice when it ships outside Canada ([Print a BOL](../despatch-finance/print-a-bol.md#shipping-to-the-us)).
  They belong to the item, so they can be set at any time, whatever its versions' status
  (`estimating.edit`).
- **Route**: how the job runs through the factory ([Set an item's route](set-an-item-route.md)).
  Outside work has its name ("Wax coating, done by a supplier"), with the machine holding its place.
- **Partition pieces** (partitions): how the partition is cut (slotted or
  die cut, pieces together or separately), each piece with how many a partition takes, its size
  and slots, and each sheet with its number up, its die and the sheets the first price break
  takes, with the working ("6 partitions a sheet (3 rows of 2 long + 4 short)"). RL One works the
  number up out from the pieces when the pieces or the sheet change, with the strips along the
  sheet's length; a number out typed on the item stands if that many can be cut. The design shows
  the long pieces as the blank and the short pieces under it, with how many a partition takes.
  **Put the pieces on file** gives a partition from the old system its pieces
  ([Complete an item with something missing](complete-an-old-item.md)), and **Edit pieces** changes
  them when they are all slotted from one sheet; otherwise requote the item.
- **Lamination** ([Add an inner sleeve](add-an-inner-sleeve.md)).
- **Costing**: costed on the quote engine or not, with **Cost it** / **Recost**
  ([Cost an item](cost-an-item.md)). An amber note here or on **Route** says the design changed
  since: see [Change an approved item](change-an-approved-item.md#costing-and-route).
- **Tooling**: the die and plates and where they are kept; a die or plate number opens it on
  the Dies or Plates list. Changing a location needs
  `production.edit`.
- **Stock**: the finished goods on hand of the version you are looking at, with how much is
  free and how much is held for jobs, and **Pallets and history** (the version's stock part:
  its pallets, minimum stock and every movement). Under it, each other version that has stock.
  **Move here** beside one brings its free stock to the version shown
  ([Change an approved item](change-an-approved-item.md)).
- **Versions**: every version, with what it has in stock; click one to view it.
- **Additional charges**: plates, dies, set-up, charged **Once** or **Each**, with **Edit**.

### Price breaks for a US dollar customer

When the customer's **Currency** is USD, each price break has two prices, and every heading names
its currency:

- **Price each (CAD)** (or **Price / 1,000 (CAD)**): the item's own price. Items are priced in
  Canadian dollars whoever they are for. **Cost / 1,000 (CAD)** and **Min. order (CAD)** are
  Canadian too.
- **Price each (USD)**: what an order for exactly that quantity is priced at today. It is the CAD
  price ÷ the **US$ selling divisor**, to 3 decimals; the line under the table gives the divisor.
- **Price list** under a USD price means it comes from the customer's own US dollar price list,
  which orders use before the break, so it is not the CAD price converted.
- A second, smaller price with a date ("$1.650 from 02/01/27") means a price increase is approved
  but not in effect yet: the first price is what an order pays today, the second what it pays from
  that date.

**Edit** and **Minimums** take Canadian dollars and say so. A Canadian customer's item shows one
price, as before. More in [Orders in US dollars](../sales/orders-in-us-dollars.md).

## Steps not on the route

An item made from a quote says **Quoted, but not on the route** when no machine was set for a step
at the time. Planning can't see that step and the job sheet prints it as a note. With
`estimating.edit` you get:

1. **Machines to pick**, for each step that still has none, and **Machines**, for each step whose
   rate has one by now: change it when this item runs somewhere else. The rate stays as it is.
2. **Add to the route**: puts the steps on the item's route with their quoted times, and on its jobs
   nobody has started, which it names. The note goes. Print those job sheets again: the old
   copies are void. An approved item needs no new version for this.
3. **Already there or not needed: remove the note**, when someone has added the step by hand.

A job that has started is left as it is: [change its route](../production/change-a-job-route.md) if
the step still has to be done. A job's page shows the same notice.

## The other tabs

- **Order history**: every order line for the item, however many, newest order first (needs
  `orders.view`); more load as you scroll. Each line has its
  order, the date it was ordered, the item number with its version (`ZZ1001.1`), the quantity, how much has shipped, and its
  status; click a line to open the order. With `prices.view`, **Value** is the line's value
  and **Price** what it sold at ("$1.50 ea", "$1,500.00 / 1,000"); with `costs.view`, **Cost** is
  the line's cost and **Cost each** the cost of one. Use **Price** and **Cost each** to compare
  what was charged per box from one order to the next. On a stock item, which any customer can
  order, a **Customer** column says who ordered each line; click the code to open the customer.
  The heading counts the lines and totals what was ordered and what it cost, leaving out
  cancelled lines from the totals, and gives the date of the last order.
- **Jobs**: the item's latest 100 jobs, sample jobs included, each with its order (or Sample or
  Stock job), the item number it was made to, quantity, due date and status (needs `production.view`).
- **Samples**: sample requests and the customer's replies, with **New sample**
  ([Request a sample](request-a-sample.md)); an archived item takes no new ones.
- **Documents**: links to artwork, drawings and instructions kept elsewhere (a web address or a
  `\\server\share` path), each with notes and **Remind on job sheet** / **Remind on
  acknowledgement** (**Add document**); and under them the item's uploaded
  [files](../general/files-on-records.md) (artwork, PDFs). The tab counts both. Below them,
  **Die … files** and **Plate … files**: the CAD drawings, PDFs and photos kept with the die
  and plate the item names ([Dies and printing plates](../production/dies-and-plates.md)),
  for staff with `tooling.view`. Upload there and the file is kept with the die or plate,
  so every item that uses it shows it. Whoever keeps dies and plates (`tooling.edit`: Order
  desk, Production / Planning, Manager, Admin) can also add files to the
  item itself, without being able to change the item.
- **Comments**: the [conversation about the item](../general/comments-and-notifications.md).
- **History**: copies, moves, archiving, AI checks and the reasons given for changes to an
  ordered item, then every change, old value to new, with who and when.
- **Notes**: job notes and special requirements (both printed on every job sheet: keep them
  short, for the floor), internal notes (for the office, never printed; a converted quote's
  details), notes for the customer.

## The design form (Edit)

**Edit** opens the whole design in one wide window, its groups side by side. The **?** beside a
group's title says what its fields do. The groups:

- **Product**: Description, **Customer's name for it** (the customer ref, what the customer calls
  it (BOX32), printed as "Your ref" on their acknowledgement, BOL and invoice), Alt ref,
  Classification, Selling price unit (each, per 100, per 1,000 or for the lot), Deliver to and
  Contact.
- **Style and size**: Style and flute, Length, Width, Depth, Joint, Closure, Glue flap.
- **Board**: Board from (No board yet, A mill, or Stock sheets) and **Linerboard combination**
  (the board grade's, or the item's own for a special board, see
  [Linerboard combination](linerboard-combination.md)).
- **Supply**: Bought in, and then Delivered.
- **Print**: Printed, Print method, Plate / artwork ref, Colours (up to 6), Hand holes.
- **Blank**: a drawing of the blank with its scores, Blank width and length, Mill scores, Cross
  scores, Reverse scores; then the blanks and scores of any further components.
- **Sheet sizes**: Die cut (Not die cut, Full die cut, Partial die cut or Box with die-cut
  features); Die number; Finished size width and length; Number out across and along; Trim on; Width
  and Length trim; Sheet size width and length; Production sheet; Custom sheet size; Press sheets
  across and along and Cut-down trim for the order sheet, with suggested layouts, the supplier
  check and the order sheets needed: see [Die-cut sheet sizes](die-cut-sheet-sizes.md).
- **Packing**: Pallet type, Quantity per pallet, Quantity per bundle, Labels per pallet, Straps,
  Max pallet height, Shroud, Fixed pallet quantity, Bundled, Overhang allowed, Shrink wrap.
- **Notes**: Job notes, Special requirements, Internal notes, Notes for the customer.

Sizes are inches; type `18.3125` or `18 5/16`. See [Box sizes, blanks and scores](box-geometry.md).

### The blank, scores and sheet follow the box

For a style that works its blank out (its dimensions mode is calculated, with a FEFCO blank
layout), changing the **style and flute**, **Length**, **Width**, **Depth** or **Glue flap**
works the **blank** and the **scores** out again, exactly as a quote for the same box does.
The **sheet size**, when the item has one, follows the blank too: the blank times the number
out plus trim (an item cut from stock board has none: it runs on the stock board's sheet). A
full or partial die cut with a finished size runs on that plus trim instead, and a box with
die-cut features on its blank. Changing the number out, the finished size or the trim works it out
again.

Each of the three shows **Calculated** or **Manual**:

- Type over the blank, a score or the sheet size and it turns **Manual** (on a die cut, typing
  the sheet size works the finished size out instead): later changes to
  the box leave it as you typed it. **Recalculate** puts the worked-out value back.
- The **Blank width** and **Blank length** are locked so nobody changes them by accident: click
  **Change sheet size** to type over them (**Lock sheet size** locks them again). A blank typed
  over shows **Manual sheet size, calculated 22.5625 × 44.25** and, where the scores no longer
  add up to it, says so ("Mill scores total 22.5625″, blank width is now 23″"). **Reset to
  calculated** puts the worked-out blank back and locks it. The item's **History** records who
  changed it and when.
- While the blank is typed over, the scores wait too (they add up to the worked-out blank).
- An item saved before RL One worked this out keeps its blank: where it differs from the
  calculation it opens as **Manual**, with **Recalculate** offered. Nothing changes unless you
  press it.
- Manual or calculated is saved with the item, so it opens the same next time.
- A pad's blank is its length and width. It has no scores unless you type them.
- A style whose blank or scores are keyed (manual dimensions, die cut) says so, and you type
  them. Changing a box to such a style clears the blank and scores that were worked out for the
  box; ones you typed stay.

### Production sheet

Under **Sheet sizes**, **Production sheet** plans the sheet this item's jobs run on, with what RL One
works out from it: the **sheet**, the **number up** (across × along), the **trim** left at
each edge, the **waste** (the share of the sheet not used by blanks) and the **sheets** a
quantity needs (**Sheets for**, starting at the first price break; no overs added).

- **Run on a stock sheet size** (needs Purchasing view): pick a stock board sheet with free
  stock. Each shows how many blanks fit, least waste first. Picking one sets the sheet size to
  that size, the number out across and along, and the trim, and clears **Custom sheet size**.
- Type a sheet size, then **Lay out on this sheet** to fit as many blanks as it holds.
- On a partition both count whole partitions (or pieces of one kind, when the long and short pieces are
  cut from different sheets). One with a die keeps the die's number.
- Change **Number out across** or **along** to run a different number up. On a worked-out
  sheet the sheet follows; on a sheet you set, RL One warns when the blanks no longer fit, with
  how many the sheet does fit. On a partition the number counts whole partitions, and the warning
  shows only when that many can't come off the sheet. Saving a number the sheet can't hold asks
  **Is that right?** first.

Picking or typing a sheet marks the sheet size **Manual**. The job sheet, **Board to
order**, board decisions and issuing material all use this sheet and number up. A board
decision that puts one job onto stock sheets still overrides it for that job.

### Scores

Each score is its own row: **Add score** adds one, the bin deletes one, and the handle drags it
into place (or Alt + arrow up or down on the handle). Each row shows where its score line falls.
Above the list, the running total shows against the blank width (mill scores) or length (cross
scores): **adds up**, or how much it is short or over. Save refuses scores that do not add up
to the blank. The drawing of the blank shows the score lines to scale.

**Reverse scores**, under the cross scores, has a tick for each cross score line (Line 1 is
the one nearest the glue flap, with where it falls). Tick the lines scored from the other side
of the board. Each takes a reverse scoring tool on the slotter, and a job's route warns when its
machine takes fewer reverse tools ([Machines](../production/machines.md)). Removing cross
scores drops the ticks on lines that are no longer there. The item page lists them as
"Reverse scores: lines 1, 3".

## Good to know

- With `prices.edit` (Order desk, Quoting, Manager, Admin) the design, prices and charges change
  at any status except archived; an ordered item asks for a reason when what is made changes
  ([Change an approved item](change-an-approved-item.md)). Without it, only the latest version,
  while pending or unapproved and never ordered, can be changed. The route of an approved item
  changes with `production.edit`, while it has no steps, or when a change to its design left it
  out of date.
- If someone else saves the item's design, price breaks or charges while you have the same form
  open, what they changed comes into it and what you typed stays. Where you both changed the same
  thing, choose **Keep what I typed** or **Use theirs**. For the route, your save is refused
  instead: "… after you opened this, so yours was not saved". Close the form and make your change
  again. Nothing of theirs is lost.
- Closing a form with something typed in it asks **Discard changes?** first, and so does going Back.
- Only approved and live items, not archived, can be ordered. The first order makes it Live.
- Shop floor staff see the item without prices, costs or customer contact details.

## Coming from the old system

Replaces Specifications (`PCKt001`). The old system let staff save over an approved or ordered
version, and old orders and job sheets changed with it. RL One lets you change it too, but
started jobs and papers already sent keep the item as it was. The **Stock** panel is its stock
quantity, previous versions' stock and the stock icon.

## Related

- [Items list](items-list.md)
- [Create an item](create-an-item.md)
