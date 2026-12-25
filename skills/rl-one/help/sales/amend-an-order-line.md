---
title: Amend an order line
summary: Change an open line's quantity, due date or price, and choose whether its job and price follow.
screens: ["/orders/$orderNo"]
roles: [sales, estimating, manager, admin]
---

# Amend an order line

The customer wants more, fewer, or wants them on another day. Amend the line, and decide whether
its job (works order) and its price follow.

## Where

Sales → Sales orders → the order → click the line → **Amend quantity, date or price…**. Only on
an **open** line. Needs `orders.edit` (Sales / CSR, Manager, Admin); changing the price also
needs `prices.edit` (Quoting, Manager, Admin).

## Steps

1. **Quantity**: the new quantity, a whole number. It can't go below what has already been shipped.
2. **Due date**: the new date.
3. **Job**: tick **Change the job quantity to …** and **Move the job's due date to …** for the
   job to follow. Leave unticked to change the line alone.
4. **Price** (with `prices.edit`):
   - **Keep** the current price;
   - **Re-price to $…** at the new quantity (by [the pricing rule](how-a-line-is-priced.md));
   - **Another price**: type a **New price**.

   Without `prices.edit` the price is kept.
5. If anything is on order for the line (a bought-in PO line, board for the job), **On order for
   this line** offers each at its new quantity, ticked. Untick any that should stay as they are.
6. **Reason** (optional): kept on the line's history.
7. Press **Save amendment**. "Line n amended" confirms it.

## Good to know

- The cost price follows the quantity, and the dialog shows it changing.
- A kit line lists what the change does to each component.
- A new quantity or price that takes the line below its minimum order value asks you to accept
  it first.
- Changing a PO line needs `purchasing.edit`. Without it, untick the PO line to amend the order
  line alone.
- Every amendment shows in **Line changes** on the order, and the acknowledgement shows
  **Changed since sent**.
- The customer's price list never changes from an amendment.
- A line with call-offs can't be cut below its schedule: change the schedule first
  ([Schedule call-offs](call-offs.md)).
- To change only the PO, reference or description, see
  [Change an order's PO, delivery or line details](change-order-details.md).

## Coming from the old system

Replaces Amend line on Sales Order (`PCKt014a`). The old system did not change the works order
quantity or the line's cost price when a quantity changed; RL One asks.

## Related

- [A sales order](sales-order-record.md)
- [Cancel an order line](cancel-an-order-line.md)
