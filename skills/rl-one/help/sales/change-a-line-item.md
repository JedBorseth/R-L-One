---
title: Change an order line's item or version
summary: Put an order line, and its job, on the corrected version of the item or on another of the customer's items, so the job sheet prints the right size and drawing.
screens: ["/orders/$orderNo", "/production/$woNo", "/specs/$specNo"]
roles: [sales, manager, admin]
---

# Change an order line's item or version

The item on an order line was built wrong (wrong size, wrong flute, wrong drawing). With
`prices.edit` you can [change the item itself](../estimating/change-an-approved-item.md): jobs not
started follow it and there is nothing to move. When the fix is a new version, or another item, the
order line and its job stay on the old one until you move them: until then the job sheet still
prints the old size and drawing. Move the line with **Switch to latest version** or **Change item or
version…**.

## Where

- **Switch to latest version**: when a line is on an older version than the item's latest
  approved or live one, a blue notice says so on the order (one per line), on the job's page and
  on the item's page (**Open orders still on an older version**, with **Switch** on each line
  and **Switch all that can**). The button opens the dialog below with the latest version
  chosen.
- **Change item or version…**: Sales → Sales orders → the order → click the line →
  **Change item or version…**, to pick another version or another of the customer's items.

Both need `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

A grey notice with a lock instead of a button means the line stays on its version: its job has
started (production booked, board issued or stock received) or is complete, part of the line
has shipped, or it is a bought-in or kit line. The notice says which.

## Steps

1. Fix the item first: [raise a new version](../estimating/change-an-approved-item.md), correct
   it and [approve it](../estimating/approve-an-item.md). Or make a new item for the customer
   and approve that.
2. On the order, choose **Change item or version…** on the line's menu.
3. **Item** shows the line's item; type another of the customer's item numbers to use that
   instead.
4. **Version** proposes the item's latest version. Pick another if you need to.
5. Before you press anything, the dialog shows what will happen: whether the job moves with
   the line, what to check after, and the line's **price**, price per pallet (**Pallets**) and
   **cost each** beside the new version's (prices need `prices.view`, costs `costs.view`). If the change would be refused, it
   says why here and **Change item** stays greyed out.
6. When the new version's price (its quoted break, else the customer's price list) or its price
   per pallet differs, **Use new price** is offered. Left clear, the line keeps the price the customer agreed.
   Ticked, see [Price changes](#price-changes) below.
7. Press **Change item**. **Keep item** backs out.
8. Read what it says to check, then press **Print job sheet** to print the corrected docket, or
   **Done**.

## What changes

- The line is for the new item. Its quantity, due and plan dates and PO stay, and so does its
  price unless you ticked **Use new price**. Its cost follows the new item. A description that was the old item's own becomes the new item's; one
  typed on the line stays.
- Its job is now for the new item, so the job sheet, the job page and the floor show the new
  size, scores, drawing, board, route and packing. The job sheet is marked **not printed**.
- **A printed job sheet is void.** If the sheet had been printed, the job's History records
  "Job sheet printed MM/DD/YY is void: item changed to …". Until it is printed again, the job
  page shows **Reprint needed — earlier copy void** with **Print job sheet**, and the floor
  tablets show the same warning on the job. Print the new sheet and take the old one off the
  floor. The new sheet's footer says it replaces the earlier copy.
- The job's steps stay as planned when the new item's route has the same machines. When the
  route differs, the job's steps are replaced with it and planned on suggested days: check the
  planning board.
- When the new item takes a different sheet and board is on order for the job, it says which
  PO: check with purchasing that the board still suits.
- An approved item becomes **Live**, as on any order.
- When the customer approved a sample of the old version and the new one has no approved
  sample, it says so: check the change with the customer.
- History on the order and on the job reads **Switched line 1 from ZZ100 to ZZ100.1** (on the
  job, **Switched from … to …**), with who did it and when.

## Price changes

Ticking **Use new price** takes the new version's price and its price per pallet:

- **With `prices.edit`** (Order desk, Manager, Admin): the line takes the new version's price
  straight away. The change shows under **Line changes** on the order.
- **Without it**: the switch still goes through, but the line **keeps its price** and the order
  shows **Line 1: price change awaiting approval**, with both prices. Someone with
  `prices.edit` presses **Approve new price** (the line takes it, shown under Line changes) or
  **Keep old price**. Both are recorded in the order's History.

Switching the line again withdraws a price still waiting.

## When the item can't be changed

The message says why and what to do instead:

- **The item isn't approved**: only an approved or live item can be ordered. Approve the new
  version first.
- **The line is already for that version**: pick the corrected version.
- **An item of another customer**: only the order's customer's items (or stock items).
- **Part shipped**: amend the quantity down to what shipped, then add the new item as a new line
  ([Add lines to an order](add-lines-to-an-order.md)).
- **The job has started** (something booked, board issued or stock received) or is complete:
  the job stays on what it was making. [Cancel the line](cancel-an-order-line.md), which
  completes the job as it stands, and add the new item as a new line.
- **Bought-in or kit line**: cancel the line and add the new item as a new line.
- **A supplier is doing work for the job**: cancel its line on the outwork PO first.

## Coming from the old system

The old system let staff save over the ordered version, so the job sheet changed under an open
job without anyone choosing it. RL One keeps the ordered version as it was and moves the line to
the corrected one when you say so. A sample approval is kept per version of the item, not per
order line, so it doesn't lock a line: the dialog warns instead.

## Related

- [A sales order](sales-order-record.md)
- [Change an approved item](../estimating/change-an-approved-item.md)
- [Cancel an order line](cancel-an-order-line.md)
- [Print job sheets](../production/print-job-sheets.md)
