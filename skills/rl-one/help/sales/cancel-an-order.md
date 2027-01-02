---
title: Cancel an order
summary: Cancel every open line of an order in one go, with its jobs, and decide what happens to stock already made and to POs raised for it.
screens: ["/orders/$orderNo"]
roles: [sales, manager, admin]
words: [delete an order]
---

# Cancel an order

The customer cancels the whole order. Cancel it in one go instead of line by line. Each line
follows the same rules as [cancelling one line](cancel-an-order-line.md), and either every open
line is cancelled or none is.

## Where

Sales → Sales orders → the order → **More order actions** (the three dots) → **Cancel order…**.
Only on an open order. Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin).

## Steps

1. Read the lines listed: none of them will be made or shipped. Jobs that have started are named;
   they are completed as they stand instead of being cancelled.
2. If boxes are already made, choose where they go: written off to waste, or kept as free stock.
   One answer covers every line.
3. Check what is on order for the lines (bought-in goods, board for the jobs) and whether it is
   cancelled too.
4. If the customer paid ahead or was billed a deposit, a box says what is owed back. RL One doesn't pay
   it. After cancelling, credit the deposit or move it to another order
   ([What is left over](../despatch-finance/deposits.md#what-is-left-over)), and have accounts refund what
   was paid. A deposit still **To issue** is [voided](../despatch-finance/void-an-invoice.md) instead.
5. Press **Cancel order** (or **Cancel order and PO lines**, or **Cancel order, keep board**).
   **Keep order** backs out.

## When it can't be cancelled

- **Part shipped**: a line has shipped some of its quantity. Amend it down to what shipped
  ([Amend an order line](amend-an-order-line.md)), then cancel the rest.
- Anything that stops one line stops the order, and the message names the line: a timer running on
  its job, outwork at a supplier, goods already in on its PO.
- Cancelling PO lines with it needs `purchasing.edit`.

## Good to know

- Cancelling can't be undone.
- If somebody has cancelled it already, RL One says "Order … is already cancelled" and shows the order
  as it is now.
- **Tooling it was to bill.** A die, plates or tooling not invoiced yet is paid by nobody. A quote
  that had it as already paid on this order bills it again. When another order for the item was taken
  without it, the cancelled order says "Tooling for item … is now unbilled" and which order to add it
  to, with **Edit charges**.
- Lines already shipped in full stay as they are, with their invoices. The dialog then says
  **Cancel what is left of order …**, and the order becomes Complete instead of Cancelled.

## Coming from the old system

The old system cancelled an order line by line on Sales Order (`PCKt014`).

## Related

- [Cancel an order line](cancel-an-order-line.md)
- [A sales order](sales-order-record.md)
