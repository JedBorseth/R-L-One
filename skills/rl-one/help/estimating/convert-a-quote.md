---
title: Turn a won quote into an item and order
summary: Convert a quote the customer accepted into an item with its board, style, route and price breaks, and optionally raise the sales order.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Turn a won quote into an item and order

When the customer accepts, convert the quote. That marks it **Won**, makes the item the factory
works to, and can raise the customer's order in the same step.

## Where

On the quote, **Convert to order**. Needs `estimating.edit`; raising the order also needs
`orders.edit`. Not offered on a lost quote, a quote already converted, or one replaced by a
requote. Greyed while the quote still needs approval or AI checking.

## Steps

1. Click **Convert to order**. The **Convert quote … to an item** dialog reads the quote.
2. **Price breaks for the item**: tick the quantities that become the item's price breaks (at
   least one). Their prices are pinned, so a later recost keeps them.
3. **The job**:
   - **Supply**: Make it here, Buy it in, receive into stock, or Buy it in, the supplier ships it.
     A bought-in item has no board or route and its order line goes to purchasing.
   - **Board**: the board the job is cut from. Matches for the quoted board are listed first.
     If "No RL One board matches it", pick one: without it the job can't reach Board to order.
     For a board [typed on the quote](use-a-board-that-isnt-listed.md), **Add it to the board
     list** (Managers and Admins) opens filled in from the quote and then picks it. The quote's
     price doesn't change.
   - **Inner sleeve board** (laminated quotes), **Style** (matched from the quote's style),
     **Pallet quantity** and **Die number** (blank = new die). Change any of them.
   - A quote made of pieces (a custom quote with several board lines, or one line at more than
     one piece per unit) becomes a kit with one item per piece; pick each piece's board.
   - A partition becomes one item. Cut separately, its long pieces are the item's blank and its
     short pieces its second component, each with its own sheet, so Board to order proposes the
     right sheets for each; the item page lists them under **Partition pieces**.
   - **Kit components** (kitted quotes): list the items and bought-in parts in one kit.
   - **Charges to be confirmed**: plates or tooling quoted without an amount. Type what each costs
     the customer, or leave it blank: it isn't charged until someone adds it to the order's
     charges, and the item's internal notes say so.
   - Route steps whose quoting rate names no RL One machine are listed, with a link to Setup ›
     Quoting rates. The job notes name them, so the job sheet tells the floor.
4. **Customer** shows the credit status; pick the **Delivery address**.
5. **Also raise a sales order** (ticked for staff who can enter orders): pick the **Price break**,
   the **Quantity**, **Required by** and the **Customer PO / reference**. The order pays the
   price of the break its quantity falls in (the largest quoted quantity at or below it), shown
   under the fields: 2,000 picked off a 5,000 break pays the 1,000 break's price. A quantity
   under the smallest break can't be ordered from the quote; requote for it. For a customer billed
   in US dollars the dialog shows the quote's C$ prices and says they will be converted.
6. Click **Create item and order** (or **Create item**).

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
The job notes stay empty unless a step has no machine, so the job sheet carries no block of
notes.

An old quote read by an AI also gives its item the old item number, its price history, its
original quote files and the note of where it was read from and who checked it.

## Good to know

- With an order, the item is approved with it, and the quote's one-time charges (plates, dies)
  go on that order to bill on its first invoice.
- A quote ticked **New die needed** or **New print plate needed** puts the die or plates on
  [Tooling to order](../purchasing-stock/tooling-to-order.md), for the item (and the order, if
  one was entered). Nothing is bought until purchasing raises a tooling PO.
- Without an order, the item starts **Pending**: approve it on the item page
  ([Approve an item](approve-an-item.md)), then enter the order from the item. One-time charges
  stay on the item; add them to the order by hand.
- A prospect must become a customer first; the dialog offers that. An account on stop gets the
  item but no order.
- Overs are never carried to the job: board is ordered for quantity ÷ number up.
- A quote whose board has no price at a chosen break (or the ordered one) can't be converted:
  type a $/MSF on the quote first.
- A won partition shows its chipboard rolls with **Raise roll PO**.

## Coming from the old system

In the old system the quotation already was the spec, and Create Order raised the order. In RL One
the quote stays as the record of how it was priced, and the item is made from it.

## Related

- [Item page](item-page.md)
- [Approve an item](approve-an-item.md)
- [Make an item a kit](make-a-kit.md)
