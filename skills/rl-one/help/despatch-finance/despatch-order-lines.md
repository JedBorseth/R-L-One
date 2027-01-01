---
title: Ship order lines (create a BOL)
summary: Ship one or more order lines of a customer on a BOL, which takes the stock and raises the invoice.
screens: ["/despatch"]
roles: [purchasing, manager, admin]
words: [ship, ship an order, ship this order, create a bol]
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
   outstanding, shown beside it; when lines share an item, at what the lines above leave) and, if you know them, its **Pallets**. Shipping less for good? Tick
   [**Close … short**](part-shipments-and-over-under.md).
   Under the line are the pallets it comes off, with their locations: change any that differ from
   what was loaded ([Which pallets went](draft-despatch-notes.md#which-pallets-went)).
   The customer's PO is under each line. If the order came without one, type it there: it is
   saved on the order line and prints on the BOL and the invoice. A warning names the lines
   without one when the customer wants a PO on every order: they can ship, but the invoice can't
   be issued without the PO unless accounts give a reason.
4. **Ship date** is today. Another date shows a warning, because the invoice takes the
   same date: tick **Use … anyway** to keep it.
5. **Carrier**: the freight company, when one takes it. It starts with the carrier
   this order's last BOL to the same address went by, with its freight terms, class and **Bill freight
   to**, else the usual carrier of the delivery address, else the customer's. **BOL number**: leave as
   *Automatic*.
6. **Deliver to**: the order's address. Pick another to ship elsewhere; when the orders
   deliver somewhere else, tick **Move the order to this address** to ship there.
7. **Delivery** shows the customer's usual terms. **Change** to set method, window, freight
   terms and call ahead for this BOL only.
   When it goes by **Carrier**, **For the carrier's BOL** takes what the carrier's paperwork asks
   for, all optional: **PRO number**, **Freight class**, **Declared value ($)** and **Bill freight
   to** (a third party's name, address and account). The freight class and who is billed start with
   what the [address](../sales/delivery-addresses.md) or the [customer](../sales/edit-a-customer.md)
   usually has. If it goes by carrier and none is named, or the freight is Third party and
   **Bill freight to** is empty, a note above the buttons says so: the BOL would print without them.
   You can still ship. No PRO number yet? Add it later with
   [Change delivery](change-delivery-or-freight.md).
8. Optional: **Gross weight (lb)**, **Net weight (lb)**, **Volume (ft³)**, **Pallets**, and a
   **Pallet breakdown** ("2 pallets of 500"); the groups must hold everything shipped, and each
   row needs both numbers. With several lines on the BOL, pick a **line** on a group to say how
   that line sits on its pallets ("3 pallets of 3,200, 1 of 3,204"): its groups must hold all of
   it. The breakdown prints beside the line on the BOL and on the invoice.
   The gross weight starts as an estimate from the items' blanks, their board grade's weight and
   their pallets, and follows the quantities; type over it if you weighed the load, or clear it.
   What the box holds goes on the BOL. It starts empty when a board grade has no weight
   (Setup → Board grades), an item has no board or blank size, or an item is laminated. The dialog
   then names the board or item to put right, and what the empty pallets weigh when every item
   names the same pallet type.
   **Pallets** on a line starts at the number it was planned on when its stock was booked in as one
   lump of more than the item's quantity per pallet, and follows the quantity; change it to what you
   loaded. The trip and the pallet charge count it. If you type a total for the BOL that the lines
   don't add up to, the filled-in counts go blank.
   A line whose pallets are left blank counts the stock pallets it is taken from, on the BOL and
   in the pallet charge. When every line has a count, they can't make fewer than the BOL's total.
9. **Notes**: anything particular to this BOL. The customer's standing instructions are shown
   above it and print on every BOL anyway. The order's own **special instructions** are shown too,
   and print on this BOL. **Driver only** is a note for whoever drives it, on the trip sheet and in
   driver mode but never on the BOL or the invoice. It starts with the address's note, else the
   customer's.
10. Tick **Blind BOL** if it ships without our name ([blind BOL](blind-bol.md)). It is ticked
    already when the address is marked **Always ship blind** or the delivery is tagged blind on the
    delivery board; untick it to ship this one with our
    name.
11. If freight is set up, check the freight line (**Change freight**, **Remove freight**). On a
    Collect or Third party load there is none, and adding some asks why.
12. If the dialog says **Notify first** or **Invoice before shipping**, do it, then tick
    **Customer told** or **Invoice sent** ([below](#notify-first-and-invoice-before-shipping)).
13. Above the buttons, "This also raises the invoice" gives what the invoice will come to before tax,
    with the pallets, freight and charges in it, for roles that see selling prices.
    Click **Ship and invoice**. RL One says "BOL 600123 created" and names the invoice, with who
    issues it, and opens the BOL in a side sheet with links to its
    invoice and orders, and its **Proof of delivery** section to record the delivery or upload
    the signed BOL ([Proof of delivery](proof-of-delivery.md)). **Ship another** goes back to everything ready to ship.

Or click **Save as draft** to print a note for picking first ([drafts](draft-despatch-notes.md)).

## Shipping from stock when the line has a job

A line set to be made can ship from stock instead. Its job then stays open, with its board still to
buy, until somebody cancels it. RL One never cancels it by itself, as the goods may still be wanted
for stock.

- **Before you ship**, the Create BOL dialog says "Job 300456 to make these has not started", and
  whether its board is still to buy, on order or held.
- **After**, the BOL and the order say the job is still open, with **Cancel job 300456**. That
  takes it off Production and the planning board and frees board held for it. If its board is on
  a PO, you choose whether to cancel that or keep it as free stock. Needs `production.edit` (Order
  desk, Production / Planning, Manager, Admin); for anyone else the notice names who can.
- Until then the job is marked **Order shipped** on Board to order and **Shipped** on the
  planning board, and **Tick all** on Board to order leaves it out.

## Notify first and Invoice before shipping

Some customers must be told before their goods leave, or need the invoice first (to clear the
border, say). It is ticked on the [customer](../sales/edit-a-customer.md) or on one
[delivery address](../sales/delivery-addresses.md). Their lines show **Notify first** or
**Invoice first** beside the customer on Shipping, and **Create BOL** won't ship until whoever
ships ticks that it was done. The BOL's page keeps that it was.

- The invoice is made with the BOL. To send one before that, accounting bills the order ahead on a
  manual invoice.
- **Save as draft** doesn't ask; **Confirm shipment…** does.

## Good to know

- Only a missing customer PO can be typed here. One that is wrong is changed on the
  [order](../sales/change-order-details.md).
- When the button is greyed out, the reason is beside it ("Enter a quantity above 0 on every
  line", "Line … has only … in stock to ship", "No … is left in stock for line …", "These lines go to different delivery addresses").
- If someone else ships one of your lines while the dialog is open, it says which line has gone
  and leaves it off; the other lines keep what you typed.
- The dialog stays open until the BOL is saved, so it can't be made twice by mistake.
- Lines of one item share its free stock. If they want more than there is between them, nothing
  ships: the dialog names the lines, what they want and what is in stock. Ship less on one, or
  leave a line off.
- Stock comes off the line's job pallets first, then free pallets of the part, oldest first.
- A customer **on stop** can't be shipped to from Shipping: its lines can't be ticked until
  accounts take it off stop or give a [credit override](credit-overrides.md), which shows as
  **Let through by …**. Refer, Over limit and Pro forma show as a warning only.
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
