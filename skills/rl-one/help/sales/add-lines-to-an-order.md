---
title: Add lines to an open order
summary: Put more items on an order already entered, priced and saved the same way as a new order.
screens: ["/orders/$orderNo/add-lines"]
roles: [sales, manager, admin]
---

# Add lines to an open order

When the customer adds to a purchase order, put the new items on the same order rather than
entering another.

## Where

Sales → Sales orders → the order → **Add lines**. Only on an **Open** order. Needs `orders.edit`
(Sales / CSR, Order desk, Manager, Admin).

## Steps

1. Press **Add lines**. The header shows the customer and where the order is delivered.
2. **Add line**, pick the item, and fill in its **Quantity** and **Due date**, as in
   [Enter a sales order](enter-a-sales-order.md). The price is proposed the same way
   ([How an order line is priced](how-a-line-is-priced.md)), using the order's delivery address.
3. Add **Charges** if needed.
4. Press **Add to order**. "n lines added to order …" confirms it, and each new line gets its
   own job.

## Good to know

- New lines take the next line numbers on the order.
- An item already on the order says "On this order" in the picker but can be picked again: the
  same item on another date, or to another ship-to, is another line with its own job. The lines share
  a price break. If that changes the price of a line already on the order, it is listed above **Add to
  order**: leave **Re-price it too** picked, or pick **Keep its price**.
- An account that has gone on stop since can't take new lines, unless the order was let through
  with a credit override.
- A complete or cancelled order can't take lines: "Order … is complete: enter a new order
  instead".
- The acknowledgement then shows **Changed since sent**: send the customer the new one.
- Leaving the page before **Add to order** throws the new lines away (it asks first).

## Coming from the old system

Replaces adding a line on Sales Order (`PCKt014a`).

## Related

- [A sales order](sales-order-record.md)
- [Send an order acknowledgement](order-acknowledgement.md)
