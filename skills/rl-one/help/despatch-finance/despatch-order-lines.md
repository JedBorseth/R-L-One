---
title: Ship order lines (create a BOL)
summary: Ship one or more order lines of a customer on a BOL, which takes the stock and raises the invoice.
screens: ["/despatch"]
roles: [purchasing, manager, admin]
---

# Ship order lines (create a BOL)

Do this when the goods are loaded (or about to be): it makes the BOL, takes the stock off its
pallets and raises the invoice in one step.

## Where

Delivery and invoicing → **Shipping** → Ready to ship. Needs `despatch.edit` (Order desk, Production
/ Planning, Warehouse / Shipping, Manager, Admin).

Or start from the order or its job: when stock is ready, **Ship this order** opens Shipping on
that order alone with its lines ticked, so go straight to step 2.

## Steps

1. Tick the lines to ship: one customer, one delivery address (say ZZACME, order 300120 lines
   1 and 2).
2. Click **Create shipment…** in the bar at the bottom. The **Create BOL** dialog opens.
3. Check each line's **Ship** quantity (it starts at what is in stock, up to what is
   outstanding) and, if you know them, its **Pallets**. Shipping less for good? Tick
   [**Close … short**](part-shipments-and-over-under.md).
   The customer's PO is under each line. If the order came without one, type it there: it is
   saved on the order line and prints on the BOL and the invoice. A warning names the lines
   without one when the customer wants a PO on every order: they can ship, but the invoice can't
   be issued without the PO unless accounts give a reason.
4. **Ship date** is today. Another date shows a warning, because the invoice takes the
   same date: tick **Use … anyway** to keep it.
5. **Haulier**: the carrier's name, when a carrier takes it. **BOL number**: leave as
   *Automatic*.
6. **Deliver to**: the order's address. Pick another to ship elsewhere; when the orders
   deliver somewhere else, tick **Move the order to this address** to ship there.
7. **Delivery** shows the customer's usual terms. **Change** to set method, window, freight
   terms and call ahead for this BOL only.
   When it goes by **Carrier**, **For the carrier's BOL** takes what the carrier's paperwork asks
   for, all optional: **PRO number**, **Freight class**, **Declared value ($)** and **Bill freight
   to** (a third party's name, address and account). No PRO number yet? Add it later with
   [Change delivery](change-delivery-or-freight.md).
8. Optional: **Gross weight (lb)**, **Net weight (lb)**, **Volume (ft³)**, **Pallets**, and a
   **Pallet breakdown** ("2 pallets of 500"); the groups must hold everything shipped, and each
   row needs both numbers.
   The gross weight starts as an estimate from the items' blanks, their board grade's weight and
   their pallets, and follows the quantities; type over it if you weighed the load, or clear it.
   What the box holds goes on the BOL. It starts empty when a board grade has no weight
   (Setup → Board grades) or an item is laminated; then, when every item names the same pallet
   type, the dialog says what the empty pallets weigh.
   A line whose pallets are left blank counts the stock pallets it is taken from, on the BOL and
   in the pallet charge.
9. **Notes**: anything particular to this BOL. The customer's standing instructions are shown
   above it and print on every BOL anyway. The order's own **special instructions** are shown too,
   and print on this BOL.
10. Tick **Blind BOL** if it ships without our name ([blind BOL](blind-bol.md)). It is ticked
    already when the address is marked **Always ship blind**; untick it to ship this one with our
    name.
11. If freight is set up, check the freight line (**Change freight**, **Remove freight**).
12. Click **Ship and invoice**. RL One says "BOL 600123 created" and "Invoice 500456 is
    waiting for accounting to issue", and opens the BOL in a side sheet with links to its
    invoice and orders, and its **Proof of delivery** section to record the delivery or upload
    the signed BOL ([Proof of delivery](proof-of-delivery.md)). **Ship another** goes back to everything ready to ship.

Or click **Save as draft** to print a note for picking first ([drafts](draft-despatch-notes.md)).

## Good to know

- Only a missing customer PO can be typed here. One that is wrong is changed on the
  [order](../sales/change-order-details.md).
- When the button is greyed out, the reason is beside it ("Enter a quantity above 0 on every
  line", "Line … has only … in stock to ship", "These lines go to different delivery addresses").
- If someone else ships one of your lines while the dialog is open, it says which line has gone
  and leaves it off; the other lines keep what you typed.
- The dialog stays open until the BOL is saved, so it can't be made twice by mistake.
- Stock comes off the line's job pallets first, then free pallets of the part, oldest first.
- A customer **on stop** can't be shipped to from Shipping: its lines can't be ticked until
  accounts take it off stop. A [credit override](credit-overrides.md) doesn't unlock them here
  yet: with one, use **Ship** on the line's trip or on the delivery schedule or board. Refer,
  Over limit and Pro forma show as a warning only.
- Make-only lines ship without an invoice line; a BOL with nothing to bill raises no invoice.
- A BOL going on our own truck then waits for a trip on [Trips](trips-day-board.md).
- Until the invoice is issued, a mistake is undone with [Cancel BOL](cancel-a-bol.md).

## Coming from the old system

Replaces `PCKt004` and `PCKt009`. BOLs and invoices are numbered apart (BOL 600001 on,
invoices 500xxx); the old system gave both one number. The notes start empty instead of copying
the customer's narrative, because the customer's standing instructions already print on every BOL.

## Related

- [Part shipments and over/under](part-shipments-and-over-under.md)
- [Print a BOL](print-a-bol.md)
- [Edit a customer](../sales/edit-a-customer.md) (delivery terms, standing instructions)
