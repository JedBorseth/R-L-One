---
title: Turn a won quote into an item and order
summary: Convert a quote the customer accepted into an item with its board, style, route and price breaks, and optionally raise the sales order.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
words: [convert, convert a quote, quote to order]
---

# Turn a won quote into an item and order

When the customer accepts, convert the quote. That marks it **Won**, makes the item the factory
works to, and can raise the customer's order in the same step. Quotes a colleague
[marked won](mark-a-quote-won.md) wait for you on the Quotes list's **To convert** tab.

## Where

On the quote, **Convert to order**. Or without opening it: on the [Quotes list](quotes-list.md)
click the quote's [status](change-a-quotes-status.md) and pick **Convert to order**. Needs
`estimating.edit`; raising the order also needs `orders.edit`. Without that (Quoting) the button
says **Convert to item**: it makes the item, and says who enters the order. Not offered on a lost quote, a quote
already converted, or one replaced by a requote that was sent (while the requote is a draft, the
original can still be converted). Greyed while the quote still needs approval or AI
checking.

## Steps

1. Click **Convert to order**. The quote was already checked, so the dialog asks only for what the
   order needs:
   - What they said yes to, when the quote was [marked won](mark-a-quote-won.md) with it: the
     quantity, PO and date noted then are filled in, and the rest of the note shows at the top.
   - **Quantity**: type it, or click a quoted quantity (**1,000 @ $1.20**): it's the same either way.
     Tab goes on to the PO. A quoted quantity takes its quoted price. Between two breaks there is no quoted price, as in order entry: for 2,000 on
     a quote for 1,000 and 5,000, click **Use quoted break of 1,000** or requote. A quantity under
     the smallest break can't be ordered from the quote.
   - **Customer PO / reference**. A warning shows when the customer wants a PO on every order and
     there is none, or when another of their orders already has this PO; you can go on.
   - **Required by** starts at today plus the quote's **Lead time** (working days), or the sales
     [lead time](../general/lead-times.md) when the quote has none. When neither is set it starts at
     today and says so: type the date.
   - **Order** starts at **A new order**. When the customer accepted several quotes on one PO,
     convert the first one with a new order, then on each of the others open **Order** and pick that
     order under **Add to an open order** (search by order number or PO). The item goes on it as
     another line, with the quote's one-time charges added to the order's own.
   - **Check the prices** shows when a price on the quote was typed before the job changed, has no
     cost behind it, or is dearer each than a smaller quantity's. You can go on.
2. Answer anything the quote leaves open. These show only when there is something to answer:
   - **This quote can't be converted yet**: a size is missing, or its material has no price. Click
     **Put it right on the quote**, fix it, save, and convert again.
   - **The quote's material has no price**, but its selling prices were typed (an old quote, say): put
     the material right on the quote, or tick **Convert at the typed prices** (**approved prices**, when
     an approver approved it without that cost). The item's cost then leaves the material out.
   - **Delivery address**, when the customer has several and none is the default: pick where the
     order ships.
   - **Charge the quote's truck freight**, when the quote has freight beside its price. It starts ticked:
     the freight goes on the order as a charge for the quantity ordered. Untick it if the customer
     isn't to pay it.
   - **Expired** quote: **Re-date to today** (a draft) or **Requote from today** (a sent quote,
     which makes a new version) gives it today's date; or carry on.
   - **Which price the customer took**, when a partition was priced both ways: assembled or
     unassembled. It starts at the one the customer's copy gave. The item, its price, cost and steps
     follow it.
   - A **price increase since the quote's date**: tick **Convert with the increase** to raise the
     item's prices and the order's price by it. Left unticked, the quote's own prices are used.
   - **Board**, when "No RL One board matches it": pick one, or the job can't reach Board to order.
     For a board [typed on the quote](use-a-board-that-isnt-listed.md), **Add it to the board list**
     (Quoting, Manager, Admin) opens filled in from the quote and then picks it. The quote's price
     doesn't change. Can't add boards? The dialog says who to ask and what for. Mark the quote
     **Won** meanwhile: it waits under **To convert**. The same goes for the **Inner sleeve board** of a laminated quote and for the
     board of each piece of a kit.
     The board starts as the one from the supplier the quantity ordered was priced on, the one **Auto**
     took included. The **Board** line names who it is bought from and who was priced. If the two
     differ, or it isn't the board quoted, the dialog says so and opens the list: pick the right one, or
     check the other supplier's price before you order.
   - **Pallet type**, when none on Setup › Code tables matches the quote's pallet size: without it
     the item's jobs are left out of [Pallets to order](../purchasing-stock/empty-pallets.md).
   - **Supply**, when the quote has no board and no steps: say whether it is made here or bought in.
     Bought in, its line on **To order** says what the quote counted on it costing.
   - **Kit components** (kitted quotes): the items and bought-in parts in one kit, starting from those
     the quote was priced on. Type part of
     an item's number, name or customer ref and pick it from the list. In a
     [multi-part quote](multi-part-quotes.md) the list starts from the items the other parts became,
     and names the parts that are not items yet. A piece has to be an item before the kit is ordered:
     convert its own quote first with the order unticked, approve the item, then come back.
   - **Check before converting**: the title says chipboard but the board is corrugated, a step has
     no name, or the job is die cut and nothing says what the die costs. Put it right on the quote
     first; it still converts.
   - **Prospect**: a quote for a prospect can't raise an order. **Convert to customer** is in the
     dialog; then carry on.
   - **Charges to be confirmed**: plates or tooling quoted without an amount. Type what each costs
     the customer, or leave it blank: it isn't charged until someone adds it to the order's charges,
     and the item's internal notes say so.
   - **Machines to pick**: a quoted step's rate names no machine. Pick where each step runs and it
     goes on the route. "Kept on the rate, so the next quote won't ask" steps are asked once; "For
     this job only" ones (to be decided, hand stripping, hand assembly) every time. You can leave one
     blank: it stays off the route, the job sheet names it, and the job waits under **Machine to
     choose** on [Planning](../production/planning-board.md). Add it later
     from the item ([Item page](item-page.md#steps-not-on-the-route)).
3. **From the quote** says on one line what the quote fills in: the board, style, pallets, tooling,
   price breaks and delivery address. If something is wrong or different this time, click **Change**
   (next section).
4. Click **Create order** (or **Add to order …**). When it is greyed, the box just above it says what
   is missing, such as "The quote has no price for 2,000". If RL One refuses the conversion, the same
   box says why and nothing was saved. If the connection drops before RL One answers, it says so
   instead: the quote may have converted. Press the button again when you're back on, and RL One
   shows what it made without making a second one.
   When somebody typed more pieces a sheet than the sheet can hold, it asks **Is that right?** first:
   the floor is told that number, and the job would run short of sheets. It asks only about what the
   quantity you order is made with. It asks the same way when a Custom quote's blank is for an earlier
   size, style or flute, because the item would be made with that blank: go back and click **Take the
   new blank** on the quote. And when any quote's blank doesn't fit on its sheet: go back and choose
   another sheet.

Staff who can't enter orders get the same dialog without the order's details, and **Create item**.

## Change what comes from the quote

**Change** opens the rest; **Hide** closes it and keeps what you changed.

- **Price breaks for the item**: the quantities that become the item's price breaks (at least one).
  Their prices are pinned, so a later recost keeps them.
- **Supply**: Make it here, Buy it in, receive into stock, or Buy it in, the supplier ships it. A
  bought-in item has no board or route and its order line goes to purchasing.
- **Board**: the board the job is cut from. Matches for the quoted board are listed first. Type a
  grade, supplier, part number or size (**48x96**) and the best match goes to the top, whether or not
  it matches the quote: Enter takes it.
- **Roll grade** (chipboard partitions, sheeter quotes and pads on roll stock): the roll the job is
  cut from, matched to your [roll grades](../purchasing-stock/roll-grades.md) by name. The job then counts in roll demand
  and can have a roll planned. If the dialog says the grade is added when it converts, it goes on the
  board list from the roll grade's supplier. With no such roll grade, the board of that name on the
  board list is picked. If neither has it, set one up first or pick a board; you can still convert
  without, and the job sheet names the quoted stock.
- **Style**: the quote's own, in its flute. "RL One doesn't have it in BC yet: converting adds it to
  Styles" means it is copied from the same style in another flute. Nothing to do; change it only if
  the job is made another way.
- **Pallet quantity**, **Pallet type** and **Die number** (the
  quote's; it can be a new die's).
- **Tooling to order**: **New die** and **New print plates** start ticked when the quote charges for
  them (or was ticked for them), also when the new die has its **Die number** already. Untick
  anything RL already has.
- **Liner upgrades**: one on the quote (one liner or both) goes on the item as its own linerboard
  combination, so the board order and the job sheet say it. Not if you pick another board or a stock
  sheet: those come as they are. A laminated box's sleeve has it in the job notes.
- **Pieces**: a quote made of pieces (a custom quote with several board lines, or one line at more
  than one piece per unit) becomes a kit with one item per piece, each with its board. A partition
  becomes one item. Cut separately, its long pieces are the item's blank and its short pieces its
  second component, each with its own sheet, so Board to order proposes the right sheets for each;
  the item page lists them under **Partition pieces**.
- **Delivery address**: starts at the quote's **Ship to**, else the customer's default address, else
  their only one. With none on file it ships to the customer's own address.
- **Also raise a sales order**: untick it to make only the item. **Raise the order too** puts the
  order back.
- **Send for a board decision** sends this quote's jobs to
  [Board decisions](../purchasing-stock/decide-where-board-comes-from.md), where someone picks stock
  sheets or a supplier; unticked, they go to Board to order. It starts as
  [Document numbers](../general/document-numbers.md) says.

For a customer billed in US dollars the dialog shows the quote's C$ prices with the US$ beside them, at
the quote's own rate when it has one, which is the rate the order gets.

What the order is worth includes what is billed once: "$1,200.00, + $550.00 once (Cutting die,
Printing plates)".

## Once it is converted

The quote shows "Converted to item … with order …" with links to both.

## What the item gets

Its description (the quote's title, with the size when the title leaves it out), the customer ref (the quote's **Customer's name for it**), style, box and blank
sizes (a sheet size set by hand in the quote's score editor as set, its blank marked
**Manual**), scores (those set in the quote's **Edit scores…** as set, with their reverse scores,
and marked **Manual** so Edit item keeps them), glue flap, number up and the ordered sheet, die
and print (the quote's ink colours by name; one it left unnamed is `Colour 2`, to name on the
item. The internal notes say which are custom inks), packing, the price per pallet,
the route, the chosen price breaks, one-time charges as item charges, and the requirements page
and the customer's copy's **Special instructions** as special requirements (the instructions also go
on the order). What the quote worked out (the quote's internal notes, sheets to order,
layout and scores) goes in the item's **Internal notes**, for the office: it is never printed.
The job notes stay empty unless a step has no machine, the quote's **Join** is one an item has no
closure for, the job is counted and banded, its board isn't on the board list, or the quote priced
outside work or bought-in parts, so the job sheet carries no block of notes.

It also gets:

- **The quote's costing.** The **Costing** panel says when it was costed, and **Recost** opens it
  ([Cost an item](cost-an-item.md)).
- **How it is ordered**: the quote's **Minimum order**, **Lead time** and **How often they order**,
  shown when the item is put on an order.
- **The quote's samples**: those asked for from the quote are on the item's **Samples** tab, and a job
  can be raised for them.
- **The quote's files**: artwork, CAD and pictures under **Files**, for the job too. Other documents
  (the customer's PO, letters, emails) are under **Quote documents**, hidden from the shop floor
  because they can show prices.
- **Hand holes**, the **Join** as the item's closure, and **outside work** as
  a supplier's step on the route.
- **A minimum order value** on each break: the quoting settings' minimum for a break, never more
  than the break itself comes to.
- **The price unit**: a quote priced per 1,000 makes an item priced per 1,000.

An old quote read by an AI also gives its item the old item number, its price history, its
original quote files and the note of where it was read from and who checked it.

## Good to know

- A quantity quoted at the minimum order value is ordered at that amount. With so many pieces that
  a price each can't come to it (more than 5 cents out), the order line is priced as one **lot**.
- With an order, the item is approved with it, and the quote's one-time charges (plates, dies)
  go on that order to bill on its first invoice.
- **New die** and **New print plates** put the die or plates on
  [Tooling to order](../purchasing-stock/tooling-to-order.md), for the item (and the order, if
  one was entered). Nothing is bought until purchasing raises a tooling PO.
- Without an order, the item starts **Pending**: approve it on the item page
  ([Approve an item](approve-an-item.md)), then enter the order from the item. One-time charges
  stay on the item; add them to the order by hand.
- A prospect must become a customer first; the dialog offers that. An account on stop gets the
  item but no order.
- Only the customer's own open orders are offered. A line added to one ships to that order's
  delivery address, is billed in that order's currency, and takes its PO unless you type another.
- **Outside work and bought-in parts** priced on the quote are named in the item's job notes, so
  the job sheet shows them; so are **Count & band**, a custom quote's cost lines and a kitted quote's other costs. Money
  typed in their words is left off. Outside work is also a step of the job: printing and laminating
  first, die cutting before gluing, the rest before packing (move it if it goes elsewhere). Press
  **Raise PO** on it and the supplier, price and shipping of the quote are filled in
  ([Outwork](../production/outwork.md)). Bought-in parts are ordered as usual.
- Overs are never carried to the job: board is ordered for quantity ÷ number up.
- A quote whose material has no price at a chosen break (or the ordered one), or with a size
  missing, can't be converted: type it on the quote first. Typed selling prices can go ahead with a
  tick, or when the product is bought in.
- A won chipboard partition, sheeter quote or pad on roll stock shows its rolls with **Raise roll PO**.

## Coming from the old system

In the old system the quotation already was the spec, and Create Order raised the order. In RL One
the quote stays as the record of how it was priced, and the item is made from it.

## Related

- [Rebuild an old item from a quote](rebuild-an-item.md)
- [Change a quote's status](change-a-quotes-status.md)
- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
- [Make an item a kit](make-a-kit.md)
