---
title: Change an order's customer
summary: Move an order entered for the wrong account to the right one, while nothing has shipped or been invoiced.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
---

# Change an order's customer

The order was entered for the wrong account, such as another branch of the same company. Move it
instead of cancelling it and entering it again: the order and its jobs keep their numbers.

## Where

Sales → Sales orders → the order → **More order actions** (the three dots) → **Change customer…**.
Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

## Steps

1. **New customer**: pick the right account.
2. **Deliver to**: starts as their default delivery address. Pick another if needed.
3. Read any warning: they want a PO on every order and there is none, or another of their orders
   already has this PO.
4. Press **Change customer**, then check the prices and
   [send the acknowledgement](order-acknowledgement.md).

## What changes

- **Prices**: a line at a price on file takes the new customer's price. A typed price stays, and
  so does the price of an item the new customer has no price for; those lines show **Price
  typed**.
- The **acknowledgement** counts as not sent.
- **Status links** the first customer has to the order stop working.
- A price change waiting for approval is withdrawn.
- **Ordered by** is cleared: it named one of the first customer's contacts.
- A supplier delivering it straight to the first customer still has their address: a message and the
  order's page name the PO ([what to do](change-order-details.md#when-a-supplier-delivers-it)).
- The **PO** stays: [change it](change-order-details.md) if theirs is another.

## When it can't be changed

- Something has shipped, is on a draft BOL, or has been invoiced. The menu says **Part shipped:
  can't change customer** or **Invoiced: can't change customer**.
- A complaint names the order or one of its jobs. Take the order off the complaint first.
- An item belongs to the first customer. Every item must be the new customer's own or a **Stock
  item**. Cancel that line, or enter the order again with their own item.
- The new customer is billed in another currency, is a prospect or is on stop.

## Coming from the old system

The old system could not do this: the order was cancelled and keyed again.

## Related

- [A sales order](sales-order-record.md)
- [Change an order's PO, delivery or line details](change-order-details.md)
- [Cancel an order](cancel-an-order.md)
