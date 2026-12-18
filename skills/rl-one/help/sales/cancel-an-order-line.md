---
title: Cancel an order line
summary: Stop making and shipping one line of an order, with its job, and decide what happens to board or a PO bought for it.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Cancel an order line

The customer no longer wants an item. Cancel its line: it won't be made or shipped, and its job
is cancelled with it.

## Where

Sales → Sales orders → the order → click the line → **Cancel line…**. Needs `orders.edit`
(Sales / CSR, Manager, Admin).

## Steps

1. Choose **Cancel line…** on the line's menu.
2. Read what it does: "… will no longer be made or shipped. Job … is cancelled with it and its
   board freed. This can't be undone."
3. Check **On order for this line**:
   - a PO line the item is bought in on is cancelled with it;
   - board on order for the job: tick **Also cancel board** to cancel it, or leave it to come in
     as free stock.
4. Press **Cancel line** (or **Cancel line and PO lines**, or **Cancel line, keep board**).
   **Keep line** backs out.

## When a line can't be cancelled

- **Part shipped: can't cancel**: something has been despatched. Amend the quantity down to what
  has shipped instead ([Amend an order line](amend-an-order-line.md)).
- **Line is complete / cancelled**: nothing left to cancel.
- Goods came in on its bought-in PO line, or that PO is locked: the dialog explains; ask
  purchasing.
- Cancelling a PO line with it needs `purchasing.edit`; without it, ask purchasing to cancel the
  PO line first.

## Good to know

- Cancelling can't be undone. Enter the item again if the customer changes their mind.
- When every line is cancelled, the order shows **Cancelled**.

## Coming from the old system

Replaces deleting a line on Sales Order (`PCKt014`).

## Related

- [A sales order](sales-order-record.md)
- [Amend an order line](amend-an-order-line.md)
