---
title: Draft despatch notes
summary: Save a BOL as a draft note to print for picking, then confirm what was actually loaded or cancel it.
screens: ["/despatch", "/despatches/drafts/$draftNo", "/despatches/drafts/$draftNo/print"]
roles: [purchasing, manager, admin]
---

# Draft despatch notes

A draft note (D1, D2…) is a BOL prepared for the warehouse to pick and load. Nothing moves and
nothing is invoiced until it is confirmed.

## Where

Despatch → **Create despatch…** → **Save as draft**. Open drafts are on the Despatch screen's
**Draft notes** tab. Needs `despatch.edit`.

## Steps

1. Tick the lines on Ready to despatch and click **Create despatch…**.
2. Fill in quantities, pallets, date, haulier, delivery and notes as for a BOL.
3. Click **Save as draft**. RL One says "Draft note D7 saved" and opens the draft's page.
4. **Print draft note**: one letter page listing each line's order/line, Job # (to find its
   pallets; "—" for bought-in and stock lines), PO, item and quantity, with a column to write
   in what was loaded.
5. When the truck is loaded, open the draft and click **Confirm despatch…**. Untick lines left
   behind, enter the **Loaded** quantity and **Pallets** for each, and the despatch date.
6. Click **Despatch and invoice**. The BOL and invoice are made; the draft shows **Confirmed
   as** with a link to the BOL.

To drop a draft: **Cancel draft**, give a reason.

## Good to know

- The draft gets the same checks as a despatch where they don't need stock: customer on stop,
  one delivery address, the over/under allowance, drop-ship. Stock is checked on confirm.
- An order line (or one call-off instalment) can be on one open draft at a time, so it is never
  picked twice.
- A line that closed since the draft was saved shows "Order line no longer open".
- Statuses: **To confirm**, **Confirmed**, **Cancelled**.
- [Delivery requirements](delivery-requirements.md) can list lines with no draft yet ("Despatch
  note not printed") or on an open draft ("Despatch not confirmed").

## Coming from the old system

Replaces Draft Despatch (`PCKt027`) and Confirm Draft Despatch (`PCKt028`). RL One numbers
drafts apart, lets you cancel one, and stops a line going on two drafts.

## Related

- [Despatch order lines](despatch-order-lines.md)
