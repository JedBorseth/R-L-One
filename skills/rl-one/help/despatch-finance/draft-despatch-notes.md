---
title: Draft BOLs
summary: Save a BOL as a draft note to print for picking, then confirm what was actually loaded or cancel it.
screens: ["/despatch", "/despatches/drafts/$draftNo", "/despatches/drafts/$draftNo/print"]
roles: [purchasing, manager, admin]
---

# Draft BOLs

A draft note (D1, D2…) is a BOL prepared for the warehouse to pick and load. Nothing moves and
nothing is invoiced until it is confirmed.

## Where

Shipping → **Create shipment…** → **Save as draft**. Open drafts are on the Shipping screen's
**Draft notes** tab. Needs `despatch.edit`.

## Steps

1. Tick the lines on Ready to ship and click **Create shipment…**.
2. Fill in quantities, pallets, date, carrier, delivery and notes as for a BOL.
3. Click **Save as draft**. RL One says "Draft note D7 saved" and opens the draft's page.
4. **Print draft note**: a PDF of one letter page listing each line's order/line, Job # (to find
   its pallets; "—" for bought-in and stock lines), PO, item, delivery ref. and quantity, **Pick from**
   (each pallet's number, how many to take off it and its location, in walking order: by location
   as Setup → Code tables lists them, then by pallet number), and the
   orders' special instructions, with a column to
   write in what was loaded and **Picked by**, **Loaded by** and **Date** at the foot. A long
   draft shrinks to stay on its one page.
5. When the truck is loaded, open the draft and click **Confirm shipment…**. Untick lines left
   behind, enter the **Loaded** quantity and **Pallets** for each, and the ship date. Under each
   line are the [pallets loaded](#which-pallets-went), as on the pick list: change any that differ. A customer who
   must be told, or sent the invoice, first has a box to tick here
   ([Notify first](despatch-order-lines.md#notify-first-and-invoice-before-shipping)). A note says when
   the draft names no carrier or nobody to bill for third-party freight: add it on the BOL with
   [Change delivery](change-delivery-or-freight.md).
6. Click **Ship and invoice**. The BOL and invoice are made; the draft shows **Confirmed
   as** with a link to the BOL.

To drop a draft: **Cancel draft**, give a reason.

From the [delivery board](delivery-board.md), **Print BOL** on a card makes the draft and opens
it to print in one go, then comes back to the board.

## Which pallets went

The stock leaves the pallets named here, where they stand, so the list of what is on which rack
stays right.

- Nothing changed: leave them. They are the ones on the pick list.
- **A pallet came up short:** type what came off it. The line's **Loaded** quantity follows.
- **Another pallet went instead:** press **N other pallets**, clear the one that stayed, and type the
  quantity on the one that went. A pallet on another draft's pick list says so.

Once the BOL is made its pallets can't be changed. If they are wrong,
[cancel the BOL](cancel-a-bol.md) while its invoice is pending and ship it again.

## Good to know

- **Which pallets are picked:** the job's own first, then the free ones that came in longest ago.
  Pallets on another draft's printed list are left for that one.
- Printing the note fixes its pallets: stock coming in afterwards doesn't change them. One that has
  been used up since is made up from the others, so print again if stock has gone. A line on more
  than eight pallets lists their numbers by location.
- The printed draft shows the carrier and how each line is to sit on its pallets. The **Driver
  only** note is on the draft's page, never on the print. A line loaded differently drops its
  pallet breakdown.
- The draft gets the same checks as a shipment where they don't need stock: customer on stop,
  one delivery address, the over/under allowance, drop-ship. **Save as draft** in Create BOL also
  refuses more than is in stock; **Print BOL** on the delivery board does not. Stock is checked
  again on confirm.
- An order line (or one call-off instalment) can be on one open draft at a time, so it is never
  picked twice.
- A line that closed since the draft was saved shows "No longer open" under **Order line**, a
  column that is there only then. **Call-off** and **Supplied** (Direct from supplier or From
  stock) also show only when a line needs them.
- Statuses: **To confirm**, **Confirmed**, **Cancelled**.
- **Print** on the draft note records when it was printed and by whom (needs `despatch.edit`);
  the draft's page shows it under **Printed**, and the delivery board then offers **Reprint
  BOL**.
- [Delivery requirements](delivery-requirements.md) can list lines with no draft yet ("BOL not
  printed") or on an open draft ("Shipment not confirmed").

## Coming from the old system

Replaces Draft Despatch (`PCKt027`) and Confirm Draft Despatch (`PCKt028`). RL One numbers
drafts apart, lets you cancel one, and stops a line going on two drafts.

## Related

- [Ship order lines](despatch-order-lines.md)
