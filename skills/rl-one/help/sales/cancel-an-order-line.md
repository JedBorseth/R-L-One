---
title: Cancel an order line
summary: Stop making and shipping one line of an order, with its job, and decide what happens to board or a PO bought for it.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Cancel an order line

The customer no longer wants an item, or it was made wrong. Cancel its line: it won't be made or
shipped. A job nothing has been done on is cancelled with it; a job production has already
worked on is completed as it stands.

## Where

Sales → Sales orders → the order → click the line → **Cancel line…**. Needs `orders.edit`
(Sales / CSR, Order desk, Manager, Admin).

To cancel every line at once, see [Cancel an order](cancel-an-order.md).

## Steps

1. Choose **Cancel line…** on the line's menu.
2. Read what it does: "… will no longer be made or shipped. Job … is cancelled with it and its
   board freed. This can't be undone." When the job has started it says instead that the job is
   completed as it stands.
3. If the job has already put boxes in stock, choose where **the … job … made** go: **Write
   them off to waste** or **Keep them as free stock**. The cancel button waits for the choice.
4. When other lines for the same item lose their price break, they are listed with the price each
   would take. Leave **Re-price it too** picked, or pick **Keep its price**. Typed prices are never
   changed ([Split deliveries](how-a-line-is-priced.md#good-to-know)).
5. Check **On order for this line**:
   - a PO line the item is bought in on is cancelled with it;
   - board on order for the job: tick **Also cancel board** to cancel it, or leave it to come in
     as free stock.
6. Press **Cancel line** (or **Cancel line and PO lines**, or **Cancel line, keep board**).
   **Keep line** backs out.

## When a line can't be cancelled

- Something has shipped: the menu has **Close the rest short…** in place of cancelling. It ends the
  line at what shipped ([Close a line short](../despatch-finance/part-shipments-and-over-under.md#close-a-line-short)).
  **Part shipped: can't cancel** shows when call-offs are still to deliver: take them off first.
- **Line is complete / cancelled**: nothing left to cancel.
- A timer is running on the job: stop it on the floor first.
- A supplier is doing work for the job on an outwork PO: cancel its line on the PO first.
- Goods came in on its bought-in PO line, or that PO is locked: the dialog explains; ask
  purchasing.
- Cancelling a PO line with it needs `purchasing.edit`; without it, ask purchasing to cancel the
  PO line first.

## Good to know

- Cancelling can't be undone. Enter the item again if the customer changes their mind.
- Production is told to take the job's sheet off the floor.
- A started job keeps what was booked and issued on it, so its costs stay; it shows
  **Complete** with the reason "Order line cancelled". Board held for it and not used is freed.
  Boxes written off are listed as the job's leftovers.
- If the item was only drawn wrong and nothing has been made yet, you don't need to cancel:
  [change the line's item](change-a-line-item.md) to the corrected version instead.
- When every line is cancelled, the order shows **Cancelled**.

## Coming from the old system

Replaces deleting a line on Sales Order (`PCKt014`).

## Related

- [A sales order](sales-order-record.md)
- [Cancel an order](cancel-an-order.md)
- [Amend an order line](amend-an-order-line.md)
- [Change an order line's item or version](change-a-line-item.md)
