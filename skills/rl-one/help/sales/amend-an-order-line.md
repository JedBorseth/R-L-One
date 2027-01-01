---
title: Amend an order line
summary: Change an open line's quantity, due date or price, and choose whether its job and price follow.
screens: ["/orders/$orderNo"]
roles: [sales, estimating, manager, admin]
words: [change an order, change the quantity, change the due date, move a date]
---

# Amend an order line

The customer wants more, fewer, or wants them on another day. Amend the line, and decide whether
its job (works order) and its price follow.

## Where

Sales → Sales orders → the order → click the line → **Amend quantity, date or price…**. Only on
an **open** line. Needs `orders.edit` (Sales / CSR, Order desk, Manager, Admin), the price included.

## Steps

1. **Quantity**: the new quantity, a whole number. It can't go below what has already been shipped.
2. **Due date**: the new date. When it is later, pick **Why it moves** and tick **Customer told** if
   they know. **Save amendment** stays grey until **Why it moves** is picked; the line above the
   buttons says what it is waiting for. **Customer asked** and **Date was entered wrong** make it the new promise; for any
   other reason, on-time shipping still counts from the day first promised.
3. **Job**: tick **Change the job quantity to …** and **Move the job's due date to …** for the
   job to follow. Leave unticked to change the line alone. If its job sheet is already printed, the
   dialog says changing the job makes that copy void: reprint it.
   - When the new quantity is exactly what has shipped, nothing is left to make, and **Close job …:
     everything ordered has shipped** is ticked instead. A job nothing was done on is cancelled; a
     started one is completed as it stands. If it made boxes that didn't ship, say where they go
     (**Write them off to waste** or **Keep them as free stock**). Untick it to leave the job open.
   - When steps of the job are planned after the new due date, the dialog warns: "A step is
     planned after 01/08/27: Guillotine on 01/14/27." Saving tells Production, but the steps keep
     their days: planning moves them
     ([Edit, replan or cancel a job](../production/edit-replan-cancel-a-job.md)).
4. **Trip**: when the line is planned on a delivery trip and you change its due date, the dialog
   says **Planned on RT-…** with the trip's day. **Take it off RT-…** is ticked: the line goes
   back to unplanned, ready to plan again for the new date. Untick it to leave the line on the
   trip.
5. **Price**:
   - **Keep** the current price;
   - **Re-price to $…** at the new quantity (by [the pricing rule](how-a-line-is-priced.md));
   - **Another price**: type a **New price**. One that nothing on file gives marks the line
     **Price typed** ([typed prices](how-a-line-is-priced.md#typed-prices)). One below the quoted
     price asks why, and may wait for approval while the line keeps its price
     ([below the quoted price](how-a-line-is-priced.md#below-the-quoted-price)).

   When the new quantity moves other lines for the same item to another price break, they are listed
   ("Line 2 · 400: $1.500 ea → $2.000 ea"). Pick **Re-price it too** or **Keep its price**. It
   starts with whatever you chose for this line: re-pricing one re-prices them all.

   While a new item's price for the line awaits approval, only someone with `prices.edit`
   (Order desk, Quoting, Manager, Admin) can change the price; for anyone else it is kept.
6. If anything is on order for the line (a bought-in PO line, board for the job), **On order for
   this line** offers each at its new quantity, ticked. Untick any that should stay as they are.
   When the job is closing, it offers to cancel the board on order for it.
7. **Reason** (optional, except for a price below the quoted one): kept on the line's history.
8. Press **Save amendment**. A new quantity or price far above what the item has been before asks
   **Is that right?** first ([what it asks about](enter-a-sales-order.md#is-that-right)). "Line n amended" confirms it, with "It was taken off RT-…" when
   the line left its trip.

## A date later than promised

The order's lines then have two more columns: **Promised**, with the day first promised and why it
moved ("03/02/27 Board late"), and **Customer told**, which says **Not told** until you press
**Mark told** beside it. It records who and when: hold the pointer over the date to see who. RL One doesn't email
the customer for you.

## Good to know

- Production is told of a new quantity or date, whether the job follows or not. A sheet printed
  before is void: the job page and the tablets say **Reprint needed** until it is printed again
  ([Print job sheets](../production/print-job-sheets.md)). A new due date voids it only before the
  job starts.
- The cost price follows the quantity, and the dialog shows it changing.
- A kit line lists what the change does to each component.
- A new quantity or price that takes the line below its minimum order value asks you to accept
  it first.
- Changing a PO line needs `purchasing.edit`. Without it, untick the PO line to amend the order
  line alone.
- Every amendment shows in **Line changes** on the order, and the acknowledgement shows
  **Changed since sent**. A line taken off its trip shows "Taken off RT-…" there.
- Taking a line off its trip needs only `orders.edit`. Putting it on a trip again is done on the
  delivery schedule
  ([Plan an order line onto a trip](../despatch-finance/plan-an-order-line-onto-a-trip.md)).
- A trip that has left keeps its lines: the dialog says **Out on RT-…** and "The trip has left,
  so the line stays on it."
- Changing only the quantity or price never touches the trip.
- The customer's price list never changes from an amendment.
- To cancel every line at once, see [Cancel an order](cancel-an-order.md).
- A line with call-offs can't be cut below its schedule: change the schedule first
  ([Schedule call-offs](call-offs.md)).
- To change only the PO, reference or description, see
  [Change an order's PO, delivery or line details](change-order-details.md).

## Coming from the old system

Replaces Amend line on Sales Order (`PCKt014a`). The old system did not change the works order
quantity or the line's cost price when a quantity changed; RL One asks. The old system asked
"ORDER PLANNED - AMEND AND DELETE FROM TRIP?" when a planned line's due date changed; the
**Take it off RT-…** tick is the same question.

## Related

- [A sales order](sales-order-record.md)
- [Cancel an order line](cancel-an-order-line.md)
