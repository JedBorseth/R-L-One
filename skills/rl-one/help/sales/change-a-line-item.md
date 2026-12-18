---
title: Change an order line's item or version
summary: Put an order line, and its job, on the corrected version of the item or on another of the customer's items, so the job sheet prints the right size and drawing.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Change an order line's item or version

The item on an order line was built wrong (wrong size, wrong flute, wrong drawing). An ordered
version is frozen, so the fix is a new version of the item, or a new item. The order line and
its job stay on the old version until you move them: until then the job sheet still prints the
old size and drawing. Move the line with **Change item or version…**.

## Where

Sales → Sales orders → the order → click the line → **Change item or version…**. Needs
`orders.edit` (Sales / CSR, Manager, Admin).

## Steps

1. Fix the item first: [raise a new version](../estimating/change-an-approved-item.md), correct
   it and [approve it](../estimating/approve-an-item.md). Or make a new item for the customer
   and approve that.
2. On the order, choose **Change item or version…** on the line's menu.
3. **Item** shows the line's item; type another of the customer's item numbers to use that
   instead.
4. **Version** proposes the item's latest version. Pick another if you need to.
5. Press **Change item**. **Keep item** backs out.
6. Read what it says to check, then press **Print job sheet** to print the corrected docket, or
   **Done**.

## What changes

- The line is for the new item. Its quantity, price, due and plan dates and PO stay. Its cost
  follows the new item. A description that was the old item's own becomes the new item's; one
  typed on the line stays.
- Its job is now for the new item, so the job sheet, the job page and the floor show the new
  size, drawing, board and packing. The job sheet is marked **not printed**: print it again
  and throw the old one away.
- The job's steps stay as planned when the new item's route has the same machines. When the
  route differs, the job's steps are replaced with it and planned on suggested days: check the
  planning board.
- When the new item takes a different sheet and board is on order for the job, it says which
  PO: check with purchasing that the board still suits.
- An approved item becomes **Live**, as on any order.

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
the corrected one when you say so.

## Related

- [A sales order](sales-order-record.md)
- [Change an approved item (new version)](../estimating/change-an-approved-item.md)
- [Cancel an order line](cancel-an-order-line.md)
- [Print job sheets](../production/print-job-sheets.md)
