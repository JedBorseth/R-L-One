---
title: Add lines to an open order
summary: Put more items on an order already entered, on the order's own page, priced and saved the same way as a new order.
screens: ["/orders/$orderNo", "/orders/$orderNo/add-lines"]
roles: [sales, manager, admin]
---

# Add lines to an open order

When the customer adds to a purchase order, put the new items on the same order rather than
entering another.

## Where

Sales → Sales orders → the order → **Add line**, at the bottom right of its **Lines**. Only on an
**Open** order. Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

## Steps

1. Press **Add line**. An empty line opens under the order's own, with the cursor in the item box.
   Above it are the order's customer PO and where it is delivered: the new line takes both.
2. Type part of the item's number, their reference or its description, and pick it. Type the
   **Quantity**. The price fills in ([How an order line is priced](how-a-line-is-priced.md)); type
   over it if you agreed another.
3. The **Due date** is already the order's, when its open lines share one that hasn't passed. Else
   it is today plus the sales [lead time](../general/lead-times.md). Change it if you need to.
4. Press **Add line** again for each one more, and add **Charges** if needed.
5. Press **Add to order**. "n lines added to order …" confirms it, the lines join the order's, and
   each gets its own job. You stay on the order.

## Good to know

- New lines take the next line numbers on the order.
- A line's options (the arrow at its end) are the same as on a new order: its own PO, ship-to,
  call-offs and so on ([More on a line](enter-a-sales-order.md#more-on-a-line)).
- An item already on the order says "On this order" in the list but can be picked again: the
  same item on another date, or to another ship-to, is another line with its own job. The lines share
  a price break. If that changes the price of a line already on the order, it is listed above **Add to
  order**: leave **Re-price it too** picked, or pick **Keep its price**.
- An account that has gone on stop since can't take new lines, unless the order was let through
  with a credit override.
- A complete or cancelled order has no **Add line**: enter a new order instead.
- The acknowledgement then shows **Changed since sent**: send the customer the new one.
- **Cancel**, or leaving the page before **Add to order**, throws the new lines away (it asks
  first).

## Coming from the old system

Replaces adding a line on Sales Order (`PCKt014a`).

## Related

- [A sales order](sales-order-record.md)
- [Send an order acknowledgement](order-acknowledgement.md)
