---
title: Turn a won quote into an item and order
summary: Convert a quote the customer accepted into an item with its board, style, route and price breaks, and optionally raise the sales order.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Turn a won quote into an item and order

When the customer accepts, convert the quote. That marks it **Won**, makes the item the factory
works to, and can raise the customer's order in the same step. Quotes a colleague
[marked won](mark-a-quote-won.md) wait for you on the Quotes list's **To convert** tab.

## Where

On the quote, **Convert to order**. Needs `estimating.edit`; raising the order also needs
`orders.edit`. Not offered on a lost quote, a quote already converted, or one replaced by a
requote. Greyed while the quote still needs approval or AI checking.

## Steps

1. Click **Convert to order**. The **Convert quote … to an item** dialog reads the quote.
   - An **expired** quote says so at the top. **Re-date to today** (a draft) or **Requote from
     today** (a sent quote, which makes a new version) gives it today's date; or carry on.
   - When the customer has had a **price increase since the quote's date**, the dialog names it.
     Tick **Convert with the increase** to raise the item's prices and the order's price by it.
     Left unticked, the quote's own prices are used.
2. **Price breaks for the item**: tick the quantities that become the item's price breaks (at
   least one). Their prices are pinned, so a later recost keeps them.
3. **The job**:
   - **Supply**: Make it here, Buy it in, receive into stock, or Buy it in, the supplier ships it.
     A bought-in item has no board or route and its order line goes to purchasing.
   - **Board**: the board the job is cut from. Matches for the quoted board are listed first. If "No
     RL One board matches it", pick one: without it the job can't reach Board to order. For a board
     [typed on the quote](use-a-board-that-isnt-listed.md), **Add it to the board list** (Quoting,
     Manager, Admin) opens filled in from the quote and then picks it. The quote's price doesn't
     change.
   - **Roll grade** (chipboard partitions and sheeter quotes): the roll the job is cut from,
     matched to your [roll grades](../purchasing-stock/roll-grades.md) by name. The job then
     counts in roll demand and can have a roll planned. If the dialog says the grade is added when
     it converts, it goes on the board list from the roll grade's supplier. If it says no roll
     grade matches, set one up first or pick a board; you can still convert without.
   - **Style**: the quote's own, in its flute. "RL One doesn't have it in BC yet: converting adds it
     to Styles" means it is copied from the same style in another flute. Nothing to do; change it
     only if the job is made another way.
   - **Inner sleeve board** (laminated quotes), **Pallet quantity**, **Pallet type** and **Die number**
     (the quote's; it can be a new die's). Change any of them.
   - **Pallet type** is matched from the quote's pallet size to the pallet types on Setup › Code
     tables. If it says no type matches, pick one: without it the item's jobs are left out of
     [Pallets to order](../purchasing-stock/empty-pallets.md).
   - **Tooling to order**: **New die** and **New print plates** start ticked when the quote charges
     for them (or was ticked for them), also when the new die has its **Die number** already.
     Untick anything RL already has.
   - A liner upgrade on the quote (one liner or both) goes on the item as its own linerboard
     combination, so the board order and the job sheet say it. Not if you pick another board or a
     stock sheet: those come as they are. A laminated box's sleeve has it in the job notes.
   - A quote made of pieces (a custom quote with several board lines, or one line at more than
     one piece per unit) becomes a kit with one item per piece; pick each piece's board.
   - A partition becomes one item. Cut separately, its long pieces are the item's blank and its
     short pieces its second component, each with its own sheet, so Board to order proposes the
     right sheets for each; the item page lists them under **Partition pieces**.
   - **Kit components** (kitted quotes): list the items and bought-in parts in one kit. In a
     [multi-part quote](multi-part-quotes.md) the list starts from the items the other parts became.
   - **Charges to be confirmed**: plates or tooling quoted without an amount. Type what each costs
     the customer, or leave it blank: it isn't charged until someone adds it to the order's
     charges, and the item's internal notes say so.
   - **Machines to pick**: shown when a quoted step's rate names no machine. Pick where each step
     runs and it goes on the route. "Kept on the rate, so the next quote won't ask" steps are asked
     once; "For this job only" ones (to be decided, hand stripping, hand assembly) every time. You
     can leave one blank: it stays off the route, planning won't see it and the job sheet names it.
     Add it later from the item ([Item page](item-page.md#steps-not-on-the-route)).
4. **Customer** shows the credit status; check the **Delivery address**: it starts at the quote's
   **Ship to**, or the customer's default address when the quote has none.
5. **Also raise a sales order** (ticked for staff who can enter orders). **Order** starts at **A new
   order**. When the customer accepted several quotes on one PO, convert the first one with a new
   order, then on each of the others open **Order** and pick that order under **Add to an open
   order** (search by order number or PO). The item goes on it as another line, with the quote's
   one-time charges added to the order's own. Then pick the **Price break**, the **Quantity**,
   **Required by** and the **Customer PO / reference**. **Required by** starts
   at today plus the sales [lead time](../general/lead-times.md), as in order entry. A quoted
   quantity takes its quoted price. Between two breaks you choose:
   for 2,000 on a quote for 1,000 and 5,000, click **Use quoted break of 1,000** or
   requote. A quantity under the smallest break can't be ordered from the quote. For a customer billed
   in US dollars the dialog shows the quote's C$ prices and says they will be converted. A
   warning shows when the customer wants a PO on every order and there is none, or when another of
   their orders already has this PO; you can go on.
   - **Send for a board decision** sends this quote's jobs to
     [Board decisions](../purchasing-stock/decide-where-board-comes-from.md), where someone picks
     stock sheets or a supplier; unticked, they go to Board to order. It starts as
     [Document numbers](../general/document-numbers.md) says.
6. Click **Create item and order** (or **Create item and add to order …**, or **Create item**).
   When it is greyed, the box just above it says what is missing, such as "The quote has no price
   for 2,000". If RL One refuses the conversion, the same box says why and nothing was saved.

The quote shows "Converted to item … with order …" with links to both.

## What the item gets

Description, the customer ref (the quote's **Customer's name for it**), style, box and blank
sizes (a sheet size set by hand in the quote's score editor as set, its blank marked
**Manual**), scores (those set in the quote's **Edit scores…** as set, with their reverse scores,
and marked **Manual** so Edit item keeps them), glue flap, number up and the ordered sheet, die
and print (the quote's ink colours by name; one it left unnamed is `Colour 2`, to name on the
item. The internal notes say which are custom inks), packing, the price per pallet,
the route, the chosen price breaks, one-time charges as item charges, and the requirements page
as special requirements. What the quote worked out (the quote's internal notes, sheets to order,
layout and scores) goes in the item's **Internal notes**, for the office: it is never printed.
The job notes stay empty unless a step has no machine, the quote's **Join** is one an item has no
closure for, or the quote priced outside work or bought-in parts, so the job sheet carries no
block of notes.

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
- **Hand holes**, the **Join** as the item's closure, and an **outside** step of a custom quote as
  outwork on the route.
- **A minimum order value** on each break: the quoting settings' minimum for a break, never more
  than the break itself comes to.
- **The price unit**: a quote priced per 1,000 makes an item priced per 1,000.

An old quote read by an AI also gives its item the old item number, its price history, its
original quote files and the note of where it was read from and who checked it.

## Good to know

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
  the job sheet shows them; so are **Count & band**, a custom quote's cost lines and a kitted quote's other costs. Nothing
  is bought for them: raise the PO as usual.
- Overs are never carried to the job: board is ordered for quantity ÷ number up.
- A quote whose material has no price at a chosen break (or the ordered one), or with a size
  missing, can't be converted: type it on the quote first.
- A won chipboard partition or sheeter quote shows its rolls with **Raise roll PO**.

## Coming from the old system

In the old system the quotation already was the spec, and Create Order raised the order. In RL One
the quote stays as the record of how it was priced, and the item is made from it.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
- [Make an item a kit](make-a-kit.md)
